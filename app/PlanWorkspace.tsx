"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

type Point = { x: number; y: number };
type Stage = "detail" | "site";
type Tool = "select" | "calibrate" | "source" | "wall" | "detail" | "nsr";
type DrawingKind = "PDF" | "Image" | "None";

export type NoiseSource = {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  depth: number;
  height: number;
  baseLevel: number;
  rotation: number;
  mounting: "Ground" | "Roof" | "Platform" | "Other";
  centreHeightOverride: number | null;
};

export function sourceCentreHeight(source: NoiseSource): number {
  return source.centreHeightOverride ?? source.baseLevel + source.height / 2;
}

export type Nsr = {
  id: string;
  label: string;
  x: number;
  y: number;
  height: number;
  receptorType: "Dwelling" | "School" | "Office" | "Other";
  facadeReflection: boolean;
};

export type AcousticWall = {
  id: string;
  label: string;
  a: Point;
  b: Point;
  points: Point[];
  height: number;
  baseLevel: number;
  construction: string;
  surface: "Absorptive" | "Reflective" | "Mixed";
  absorptionIndex: number;
  insulationIndex: number;
};

export type DetailPlacement = Point & {
  width: number;
  depth: number;
  rotation: number;
};

export type PathDatum = {
  sourceId: string;
  sourceLabel: string;
  nsrId: string;
  nsrLabel: string;
  horizontalDistance: number;
  slantDistance: number;
  barrierScreening: number[];
  screeningWallLabel: string | null;
};

export const octaveBands = [63, 125, 250, 500, 1000, 2000, 4000, 8000] as const;
const SPEED_OF_SOUND = 343;

// Kurze-Anderson single-edge diffraction approximation (engineering form of ISO 9613-2's
// barrier term): Dz = 10 log10(3 + 20N), N the Fresnel number from the path difference z.
// Capped at 24 dB, the conventional ceiling for a single thin screen without ground/multiple
// reflection interactions - a screening-tool simplification, not the full apportioned ISO formula.
function diffractionAttenuation(pathDifference: number, frequency: number): number {
  if (pathDifference <= 0) return 0;
  const fresnelNumber = (2 * pathDifference * frequency) / SPEED_OF_SOUND;
  return Math.min(24, Math.max(0, 10 * Math.log10(3 + 20 * fresnelNumber)));
}

function segmentIntersection(a: Point, b: Point, c: Point, d: Point): Point | null {
  const denom = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / denom;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / denom;
  if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
}

type DrawingSummary = {
  fileName: string;
  fileType: DrawingKind;
  page: number;
  pageCount: number;
  calibrated: boolean;
  pixelsPerMetre: number;
  previewDataUrl: string;
  baseImageDataUrl: string;
  sourceFingerprint: string;
};

export type PlanSummary = DrawingSummary & {
  detailDrawing: DrawingSummary;
  siteDrawing: DrawingSummary;
  sources: NoiseSource[];
  nsrs: Nsr[];
  walls: AcousticWall[];
  detailPlacement: DetailPlacement | null;
  paths: PathDatum[];
};

type PlanSource =
  | { kind: "pdf"; document: PDFDocumentProxy; name: string }
  | { kind: "image"; url: string; name: string };

type GeometryDrag =
  | { type: "source"; id: string; start: Point; origin: Point }
  | { type: "wall"; id: string; start: Point; points: Point[] }
  | { type: "wall-point"; id: string; index: number; start: Point; points: Point[] }
  | { type: "nsr"; id: string; start: Point; origin: Point }
  | { type: "detail"; start: Point; origin: Point };

const materials = {
  "Timber absorptive cassette": { surface: "Absorptive" as const, absorptionIndex: 8, insulationIndex: 25 },
  "Steel absorptive cassette": { surface: "Absorptive" as const, absorptionIndex: 11, insulationIndex: 30 },
  "Dense timber fence": { surface: "Reflective" as const, absorptionIndex: 1, insulationIndex: 20 },
  "Precast concrete": { surface: "Reflective" as const, absorptionIndex: 0, insulationIndex: 35 },
  "Custom construction": { surface: "Mixed" as const, absorptionIndex: 4, insulationIndex: 25 },
};

const noDrawing: DrawingSummary = { fileName: "No drawing imported", fileType: "None", page: 1, pageCount: 1, calibrated: false, pixelsPerMetre: 0, previewDataUrl: "", baseImageDataUrl: "", sourceFingerprint: "" };

export const emptyPlanSummary: PlanSummary = {
  ...noDrawing,
  detailDrawing: noDrawing,
  siteDrawing: noDrawing,
  sources: [],
  nsrs: [],
  walls: [],
  detailPlacement: null,
  paths: [],
};

async function hashFile(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function drawingSummary(source: PlanSource | null, page: number, pageCount: number, pixelsPerMetre: number, previewDataUrl: string, baseImageDataUrl: string, sourceFingerprint: string): DrawingSummary {
  return source ? {
    fileName: source.name,
    fileType: source.kind === "pdf" ? "PDF" : "Image",
    page,
    pageCount,
    calibrated: pixelsPerMetre > 0,
    pixelsPerMetre,
    previewDataUrl,
    baseImageDataUrl,
    sourceFingerprint,
  } : noDrawing;
}

export function PlanWorkspace({ onChange, onContinue, restoreRequest }: { onChange: (summary: PlanSummary) => void; onContinue: () => void; restoreRequest?: { token: number; summary: PlanSummary } | null }) {
  const detailCanvasRef = useRef<HTMLCanvasElement>(null);
  const siteCanvasRef = useRef<HTMLCanvasElement>(null);
  const planSurfaceRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<GeometryDrag | null>(null);
  const appliedRestoreTokenRef = useRef(0);
  const detailInputRef = useRef<HTMLInputElement>(null);
  const siteInputRef = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>("detail");
  const [tool, setTool] = useState<Tool>("select");
  const [detailSource, setDetailSource] = useState<PlanSource | null>(null);
  const [siteSource, setSiteSource] = useState<PlanSource | null>(null);
  const [detailPage, setDetailPage] = useState(1);
  const [sitePage, setSitePage] = useState(1);
  const [detailPageCount, setDetailPageCount] = useState(1);
  const [sitePageCount, setSitePageCount] = useState(1);
  const [detailSize, setDetailSize] = useState({ width: 1200, height: 780 });
  const [siteSize, setSiteSize] = useState({ width: 1200, height: 780 });
  const [detailZoom, setDetailZoom] = useState(72);
  const [siteZoom, setSiteZoom] = useState(72);
  const [detailCalibration, setDetailCalibration] = useState<Point[]>([]);
  const [siteCalibration, setSiteCalibration] = useState<Point[]>([]);
  const [detailDistance, setDetailDistance] = useState(10);
  const [siteDistance, setSiteDistance] = useState(100);
  const [detailPpm, setDetailPpm] = useState(0);
  const [sitePpm, setSitePpm] = useState(0);
  const [sources, setSources] = useState<NoiseSource[]>([]);
  const [walls, setWalls] = useState<AcousticWall[]>([]);
  const [nsrs, setNsrs] = useState<Nsr[]>([]);
  const [placement, setPlacement] = useState<DetailPlacement | null>(null);
  const [wallPoints, setWallPoints] = useState<Point[]>([]);
  const [hoverPoint, setHoverPoint] = useState<Point | null>(null);
  const [selected, setSelected] = useState<{ type: "source" | "wall" | "nsr" | "detail"; id?: string } | null>(null);
  const [error, setError] = useState("");
  const [rendering, setRendering] = useState(false);
  const [detailPreview, setDetailPreview] = useState("");
  const [sitePreview, setSitePreview] = useState("");
  const [detailBaseImage, setDetailBaseImage] = useState("");
  const [siteBaseImage, setSiteBaseImage] = useState("");
  const [detailFingerprint, setDetailFingerprint] = useState("");
  const [siteFingerprint, setSiteFingerprint] = useState("");
  const [focusView, setFocusView] = useState(false);
  const [movingGeometry, setMovingGeometry] = useState(false);

  const activeSource = stage === "detail" ? detailSource : siteSource;
  const activePage = stage === "detail" ? detailPage : sitePage;
  const activePageCount = stage === "detail" ? detailPageCount : sitePageCount;
  const activeSize = stage === "detail" ? detailSize : siteSize;
  const activeZoom = stage === "detail" ? detailZoom : siteZoom;
  const activePpm = stage === "detail" ? detailPpm : sitePpm;
  const activeCalibration = stage === "detail" ? detailCalibration : siteCalibration;
  const activeKnownDistance = stage === "detail" ? detailDistance : siteDistance;
  const activeCanvasRef = stage === "detail" ? detailCanvasRef : siteCanvasRef;
  const activeInputRef = stage === "detail" ? detailInputRef : siteInputRef;
  const displaySize = useMemo(() => ({
    width: Math.max(520, activeSize.width * activeZoom / 100),
    height: Math.max(340, activeSize.height * activeZoom / 100),
  }), [activeSize, activeZoom]);

  const calibrationPixels = useMemo(() => {
    if (activeCalibration.length !== 2) return 0;
    return Math.hypot(
      (activeCalibration[1].x - activeCalibration[0].x) * activeSize.width,
      (activeCalibration[1].y - activeCalibration[0].y) * activeSize.height,
    );
  }, [activeCalibration, activeSize]);

  const mappedSources = useMemo(() => {
    if (!placement || !sitePpm) return [];
    const angle = placement.rotation * Math.PI / 180;
    return sources.map((source) => {
      const localX = (source.x - 0.5) * placement.width;
      const localY = (source.y - 0.5) * placement.depth;
      const rotatedX = localX * Math.cos(angle) - localY * Math.sin(angle);
      const rotatedY = localX * Math.sin(angle) + localY * Math.cos(angle);
      return {
        ...source,
        siteX: placement.x + rotatedX * sitePpm / siteSize.width,
        siteY: placement.y + rotatedY * sitePpm / siteSize.height,
      };
    });
  }, [placement, sitePpm, siteSize, sources]);

  const mappedWalls = useMemo(() => {
    if (!placement || !sitePpm) return [];
    const angle = placement.rotation * Math.PI / 180;
    return walls.map((wall) => {
      const points = wall.points.length ? wall.points : [wall.a, wall.b];
      const sitePoints = points.map((point) => {
        const localX = (point.x - 0.5) * placement.width;
        const localY = (point.y - 0.5) * placement.depth;
        const rotatedX = localX * Math.cos(angle) - localY * Math.sin(angle);
        const rotatedY = localX * Math.sin(angle) + localY * Math.cos(angle);
        return {
          x: placement.x + rotatedX * sitePpm / siteSize.width,
          y: placement.y + rotatedY * sitePpm / siteSize.height,
        };
      });
      return { ...wall, sitePoints };
    });
  }, [placement, sitePpm, siteSize, walls]);

  const paths = useMemo<PathDatum[]>(() => {
    if (!sitePpm) return [];
    const toReal = (point: Point) => ({ x: point.x * siteSize.width / sitePpm, y: point.y * siteSize.height / sitePpm });
    const wallSegmentsReal = mappedWalls.map((wall) => ({
      wall,
      segments: wall.sitePoints.slice(1).map((point, index) => [toReal(wall.sitePoints[index]), toReal(point)] as const),
    }));
    return mappedSources.flatMap((source) => nsrs.map((nsr) => {
      const sourceReal = toReal({ x: source.siteX, y: source.siteY });
      const nsrReal = toReal(nsr);
      const horizontalDistance = Math.hypot(sourceReal.x - nsrReal.x, sourceReal.y - nsrReal.y);
      const sourceHeight = sourceCentreHeight(source);
      const slantDistance = Math.hypot(horizontalDistance, sourceHeight - nsr.height);

      // The wall whose diffracted route adds the most extra path length dominates screening;
      // near-adjacent screens aren't summed (that would overstate attenuation).
      let dominantPathDifference = 0;
      let screeningWallLabel: string | null = null;
      for (const { wall, segments } of wallSegmentsReal) {
        for (const [segA, segB] of segments) {
          const crossing = segmentIntersection(sourceReal, nsrReal, segA, segB);
          if (!crossing) continue;
          const d1 = Math.hypot(crossing.x - sourceReal.x, crossing.y - sourceReal.y);
          const d2 = Math.hypot(crossing.x - nsrReal.x, crossing.y - nsrReal.y);
          const wallTop = wall.baseLevel + wall.height;
          // d_sw + d_wr - d_direct is positive for ANY off-line point (triangle inequality), so
          // it's not by itself proof of shielding. Only route via the wall top when it actually
          // protrudes above the direct line-of-sight at the crossing - otherwise sound clears it.
          const losHeightAtCrossing = sourceHeight + (nsr.height - sourceHeight) * (d1 / (d1 + d2));
          if (wallTop <= losHeightAtCrossing) continue;
          const dSourceToWall = Math.hypot(d1, wallTop - sourceHeight);
          const dWallToReceiver = Math.hypot(d2, wallTop - nsr.height);
          const pathDifference = dSourceToWall + dWallToReceiver - slantDistance;
          if (pathDifference > dominantPathDifference) { dominantPathDifference = pathDifference; screeningWallLabel = wall.label; }
        }
      }
      const barrierScreening = octaveBands.map((band) => diffractionAttenuation(dominantPathDifference, band));

      return { sourceId: source.id, sourceLabel: source.label, nsrId: nsr.id, nsrLabel: nsr.label, horizontalDistance, slantDistance, barrierScreening, screeningWallLabel };
    }));
  }, [mappedSources, mappedWalls, nsrs, sitePpm, siteSize]);

  useEffect(() => {
    if (!restoreRequest || restoreRequest.token === appliedRestoreTokenRef.current) return;
    appliedRestoreTokenRef.current = restoreRequest.token;
    const summary = restoreRequest.summary;
    setError("");
    const detailBase = summary.detailDrawing.baseImageDataUrl || summary.detailDrawing.previewDataUrl;
    setDetailSource(detailBase ? { kind: "image", url: detailBase, name: summary.detailDrawing.fileName } : null);
    setDetailPage(1);
    setDetailPageCount(1);
    setDetailCalibration([]);
    setDetailPpm(summary.detailDrawing.pixelsPerMetre);
    setDetailPreview(summary.detailDrawing.previewDataUrl);
    setDetailBaseImage(detailBase);
    setDetailFingerprint(summary.detailDrawing.sourceFingerprint);
    const siteBase = summary.siteDrawing.baseImageDataUrl || summary.siteDrawing.previewDataUrl;
    setSiteSource(siteBase ? { kind: "image", url: siteBase, name: summary.siteDrawing.fileName } : null);
    setSitePage(1);
    setSitePageCount(1);
    setSiteCalibration([]);
    setSitePpm(summary.siteDrawing.pixelsPerMetre);
    setSitePreview(summary.siteDrawing.previewDataUrl);
    setSiteBaseImage(siteBase);
    setSiteFingerprint(summary.siteDrawing.sourceFingerprint);
    setSources(summary.sources);
    setWalls(summary.walls);
    setNsrs(summary.nsrs);
    setPlacement(summary.detailPlacement);
    setWallPoints([]);
    setSelected(null);
    setStage("detail");
    setTool("select");
  }, [restoreRequest]);

  useEffect(() => {
    const detailDrawing = drawingSummary(detailSource, detailPage, detailPageCount, detailPpm, detailPreview, detailBaseImage, detailFingerprint);
    const siteDrawing = drawingSummary(siteSource, sitePage, sitePageCount, sitePpm, sitePreview, siteBaseImage, siteFingerprint);
    onChange({ ...siteDrawing, previewDataUrl: "", baseImageDataUrl: "", detailDrawing, siteDrawing, sources, nsrs, walls, detailPlacement: placement, paths });
  }, [detailSource, detailPage, detailPageCount, detailPpm, detailPreview, detailBaseImage, detailFingerprint, siteSource, sitePage, sitePageCount, sitePpm, sitePreview, siteBaseImage, siteFingerprint, sources, nsrs, walls, placement, paths, onChange]);

  useEffect(() => {
    let cancelled = false;
    async function renderDrawing(source: PlanSource | null, canvas: HTMLCanvasElement | null, page: number, setSize: (size: { width: number; height: number }) => void, setPreview?: (dataUrl: string) => void) {
      if (!source || !canvas) return;
      setRendering(true);
      try {
        if (source.kind === "pdf") {
          const pdfPage = await source.document.getPage(page);
          const base = pdfPage.getViewport({ scale: 1 });
          const viewport = pdfPage.getViewport({ scale: Math.min(2, 1500 / Math.max(base.width, base.height)) });
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          const context = canvas.getContext("2d", { alpha: false });
          if (!context) throw new Error("Canvas rendering is not available.");
          await pdfPage.render({ canvas, canvasContext: context, viewport }).promise;
        } else {
          const image = new Image();
          await new Promise<void>((resolve, reject) => {
            image.onload = () => resolve();
            image.onerror = () => reject(new Error("This image could not be rendered. Try PNG, JPEG or WebP."));
            image.src = source.url;
          });
          const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
          canvas.width = Math.round(image.naturalWidth * scale);
          canvas.height = Math.round(image.naturalHeight * scale);
          const context = canvas.getContext("2d", { alpha: false });
          if (!context) throw new Error("Canvas rendering is not available.");
          context.fillStyle = "#fff";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
        }
        if (!cancelled) {
          setSize({ width: canvas.width, height: canvas.height });
          if (setPreview) setPreview(canvas.toDataURL("image/jpeg", 0.78));
          setRendering(false);
        }
      } catch (reason) {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : "The drawing could not be rendered.");
          setRendering(false);
        }
      }
    }
    if (stage === "detail") void renderDrawing(detailSource, detailCanvasRef.current, detailPage, setDetailSize, setDetailBaseImage);
    else void renderDrawing(siteSource, siteCanvasRef.current, sitePage, setSiteSize, setSiteBaseImage);
    return () => { cancelled = true; };
  }, [stage, detailSource, detailPage, siteSource, sitePage]);

  useEffect(() => {
    const canvas = detailCanvasRef.current;
    if (!canvas || !detailSource || !canvas.width) return;
    const timer = window.setTimeout(() => {
      const preview = document.createElement("canvas");
      preview.width = canvas.width;
      preview.height = canvas.height;
      const context = preview.getContext("2d");
      if (!context) return;
      context.drawImage(canvas, 0, 0);
      context.lineCap = "round";
      context.lineWidth = Math.max(5, canvas.width / 220);
      context.strokeStyle = "#a8c820";
      walls.forEach((wall) => {
        const points = wall.points.length ? wall.points : [wall.a, wall.b];
        context.beginPath();
        context.moveTo(points[0].x * canvas.width, points[0].y * canvas.height);
        points.slice(1).forEach((point) => context.lineTo(point.x * canvas.width, point.y * canvas.height));
        context.stroke();
      });
      sources.forEach((source) => {
        const w = Math.max(14, source.width * detailPpm);
        const h = Math.max(14, source.depth * detailPpm);
        context.fillStyle = "#197fca";
        context.fillRect(source.x * canvas.width - w / 2, source.y * canvas.height - h / 2, w, h);
        context.strokeStyle = "#fff";
        context.lineWidth = 2;
        context.strokeRect(source.x * canvas.width - w / 2, source.y * canvas.height - h / 2, w, h);
      });
      setDetailPreview(preview.toDataURL("image/jpeg", 0.78));
    }, 50);
    return () => window.clearTimeout(timer);
  }, [sources, walls, detailPpm, detailSource, detailPage]);

  useEffect(() => {
    const canvas = siteCanvasRef.current;
    if (!canvas || !siteSource || canvas.width !== siteSize.width || canvas.height !== siteSize.height) return;
    const timer = window.setTimeout(() => {
      const preview = document.createElement("canvas");
      preview.width = canvas.width;
      preview.height = canvas.height;
      const context = preview.getContext("2d");
      if (!context) return;
      context.drawImage(canvas, 0, 0);
      if (placement && sitePpm) {
        context.save();
        context.translate(placement.x * canvas.width, placement.y * canvas.height);
        context.rotate(placement.rotation * Math.PI / 180);
        context.strokeStyle = "#197fca";
        context.lineWidth = Math.max(4, canvas.width / 260);
        context.strokeRect(-placement.width * sitePpm / 2, -placement.depth * sitePpm / 2, placement.width * sitePpm, placement.depth * sitePpm);
        context.restore();
      }
      nsrs.forEach((nsr) => {
        const r = Math.max(7, canvas.width / 160);
        context.fillStyle = "#e0725f";
        context.beginPath();
        context.arc(nsr.x * canvas.width, nsr.y * canvas.height, r, 0, Math.PI * 2);
        context.fill();
        context.strokeStyle = "#fff";
        context.lineWidth = 2;
        context.stroke();
      });
      setSitePreview(preview.toDataURL("image/jpeg", 0.78));
    }, 50);
    return () => window.clearTimeout(timer);
  }, [nsrs, placement, sitePpm, siteSource, sitePage, siteSize]);

  async function loadFile(stageToLoad: Stage, file: File) {
    setError("");
    const current = stageToLoad === "detail" ? detailSource : siteSource;
    if (current?.kind === "image") URL.revokeObjectURL(current.url);
    if (stageToLoad === "detail") resetDetailGeometry(); else resetSiteGeometry();
    const setSource = stageToLoad === "detail" ? setDetailSource : setSiteSource;
    const setPage = stageToLoad === "detail" ? setDetailPage : setSitePage;
    const setPageCount = stageToLoad === "detail" ? setDetailPageCount : setSitePageCount;
    const setFingerprint = stageToLoad === "detail" ? setDetailFingerprint : setSiteFingerprint;
    setFingerprint(await hashFile(file));
    if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      try {
        setRendering(true);
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        const document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
        setSource({ kind: "pdf", document, name: file.name });
        setPage(1);
        setPageCount(document.numPages);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "The PDF could not be opened.");
        setRendering(false);
      }
      return;
    }
    if (["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setSource({ kind: "image", url: URL.createObjectURL(file), name: file.name });
      setPage(1);
      setPageCount(1);
      return;
    }
    setError("Choose a PDF, PNG, JPEG or WebP drawing.");
  }

  function resetDetailGeometry() {
    setDetailCalibration([]); setDetailPpm(0); setSources([]); setWalls([]); setWallPoints([]); setPlacement(null); setSelected(null);
  }

  function resetSiteGeometry() {
    setSiteCalibration([]); setSitePpm(0); setNsrs([]); setPlacement(null); setSelected(null);
  }

  function switchStage(next: Stage) {
    setStage(next); setTool("select"); setSelected(null); setWallPoints([]); setError("");
  }

  function pointFromClient(clientX: number, clientY: number): Point {
    const rect = planSurfaceRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)), y: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)) };
  }

  function pointFromEvent(event: PointerEvent<HTMLDivElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)), y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)) };
  }

  function beginGeometryMove(event: PointerEvent<HTMLElement>, type: GeometryDrag["type"], id?: string, pointIndex?: number) {
    event.stopPropagation();
    if (tool !== "select") return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = pointFromClient(event.clientX, event.clientY);
    if (type === "source" && id) {
      const source = sources.find((item) => item.id === id);
      if (!source) return;
      dragRef.current = { type, id, start, origin: { x: source.x, y: source.y } };
      setSelected({ type, id });
    } else if (type === "wall" && id) {
      const wall = walls.find((item) => item.id === id);
      if (!wall) return;
      dragRef.current = { type, id, start, points: [...(wall.points.length ? wall.points : [wall.a, wall.b])] };
      setSelected({ type: "wall", id });
    } else if (type === "wall-point" && id && pointIndex !== undefined) {
      const wall = walls.find((item) => item.id === id);
      if (!wall) return;
      dragRef.current = { type, id, index: pointIndex, start, points: [...(wall.points.length ? wall.points : [wall.a, wall.b])] };
      setSelected({ type: "wall", id });
    } else if (type === "nsr" && id) {
      const nsr = nsrs.find((item) => item.id === id);
      if (!nsr) return;
      dragRef.current = { type, id, start, origin: { x: nsr.x, y: nsr.y } };
      setSelected({ type, id });
    } else if (type === "detail" && placement) {
      dragRef.current = { type, start, origin: { x: placement.x, y: placement.y } };
      setSelected({ type });
    }
    if (dragRef.current) setMovingGeometry(true);
  }

  function moveGeometry(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) {
      setHoverPoint(pointFromEvent(event));
      return;
    }
    event.preventDefault();
    const point = pointFromEvent(event);
    const rawDx = point.x - drag.start.x;
    const rawDy = point.y - drag.start.y;
    if (drag.type === "source") {
      updateSource(drag.id, { x: Math.min(0.99, Math.max(0.01, drag.origin.x + rawDx)), y: Math.min(0.99, Math.max(0.01, drag.origin.y + rawDy)) });
    } else if (drag.type === "nsr") {
      updateNsr(drag.id, { x: Math.min(0.99, Math.max(0.01, drag.origin.x + rawDx)), y: Math.min(0.99, Math.max(0.01, drag.origin.y + rawDy)) });
    } else if (drag.type === "detail") {
      setPlacement((value) => value ? { ...value, x: Math.min(0.99, Math.max(0.01, drag.origin.x + rawDx)), y: Math.min(0.99, Math.max(0.01, drag.origin.y + rawDy)) } : value);
    } else if (drag.type === "wall-point") {
      const points = drag.points.map((item, index) => index === drag.index ? point : item);
      updateWall(drag.id, { points, a: points[0], b: points[points.length - 1] });
    } else {
      const minX = Math.min(...drag.points.map((item) => item.x));
      const maxX = Math.max(...drag.points.map((item) => item.x));
      const minY = Math.min(...drag.points.map((item) => item.y));
      const maxY = Math.max(...drag.points.map((item) => item.y));
      const dx = Math.min(1 - maxX, Math.max(-minX, rawDx));
      const dy = Math.min(1 - maxY, Math.max(-minY, rawDy));
      const points = drag.points.map((item) => ({ x: item.x + dx, y: item.y + dy }));
      updateWall(drag.id, { points, a: points[0], b: points[points.length - 1] });
    }
  }

  function endGeometryMove() {
    dragRef.current = null;
    setMovingGeometry(false);
  }

  function handlePlanPointer(event: PointerEvent<HTMLDivElement>) {
    if (!activeSource) return;
    const point = pointFromEvent(event);
    setError("");
    if (tool === "calibrate") {
      if (stage === "detail") { setDetailCalibration((value) => value.length >= 2 ? [point] : [...value, point]); setDetailPpm(0); }
      else { setSiteCalibration((value) => value.length >= 2 ? [point] : [...value, point]); setSitePpm(0); }
      return;
    }
    if (stage === "detail" && tool === "source") {
      const source: NoiseSource = { id: crypto.randomUUID(), label: `S-${String(sources.length + 1).padStart(2, "0")}`, x: point.x, y: point.y, width: 2.5, depth: 1.2, height: 2.2, baseLevel: 0, rotation: 0, mounting: "Ground", centreHeightOverride: null };
      setSources((value) => [...value, source]); setSelected({ type: "source", id: source.id }); setTool("select"); return;
    }
    if (stage === "detail" && tool === "wall") {
      setWallPoints((value) => [...value, point]);
      return;
    }
    if (stage === "site" && tool === "detail") {
      const next = placement ? { ...placement, x: point.x, y: point.y } : { x: point.x, y: point.y, width: Math.max(8, detailSize.width / Math.max(1, detailPpm)), depth: Math.max(6, detailSize.height / Math.max(1, detailPpm)), rotation: 0 };
      setPlacement(next); setSelected({ type: "detail" }); setTool("select"); return;
    }
    if (stage === "site" && tool === "nsr") {
      const nsr: Nsr = { id: crypto.randomUUID(), label: `NSR-${String(nsrs.length + 1).padStart(2, "0")}`, x: point.x, y: point.y, height: 1.5, receptorType: "Dwelling", facadeReflection: true };
      setNsrs((value) => [...value, nsr]); setSelected({ type: "nsr", id: nsr.id }); setTool("select"); return;
    }
    setSelected(null);
  }

  function applyScale() {
    if (calibrationPixels <= 0 || activeKnownDistance <= 0) return;
    if (stage === "detail") setDetailPpm(calibrationPixels / detailDistance); else setSitePpm(calibrationPixels / siteDistance);
    setTool("select");
  }

  function changePage(delta: number) {
    const hasGeometry = stage === "detail" ? detailCalibration.length || sources.length || walls.length || wallPoints.length : siteCalibration.length || nsrs.length || !!placement;
    if (hasGeometry) { setError("Clear this drawing's geometry before changing PDF pages."); return; }
    if (stage === "detail") setDetailPage((value) => Math.min(detailPageCount, Math.max(1, value + delta)));
    else setSitePage((value) => Math.min(sitePageCount, Math.max(1, value + delta)));
  }

  function updateSource(id: string, patch: Partial<NoiseSource>) { setSources((value) => value.map((item) => item.id === id ? { ...item, ...patch } : item)); }
  function updateNsr(id: string, patch: Partial<Nsr>) { setNsrs((value) => value.map((item) => item.id === id ? { ...item, ...patch } : item)); }
  function updateWall(id: string, patch: Partial<AcousticWall>) { setWalls((value) => value.map((item) => item.id === id ? { ...item, ...patch } : item)); }

  function finishWall() {
    if (wallPoints.length < 2) {
      setError("Add at least two wall points before finishing the wall.");
      return;
    }
    const material = materials["Timber absorptive cassette"];
    const wall: AcousticWall = {
      id: crypto.randomUUID(),
      label: `AW-${String(walls.length + 1).padStart(2, "0")}`,
      a: wallPoints[0],
      b: wallPoints[wallPoints.length - 1],
      points: wallPoints,
      height: 3,
      baseLevel: 0,
      construction: "Timber absorptive cassette",
      surface: material.surface,
      absorptionIndex: material.absorptionIndex,
      insulationIndex: material.insulationIndex,
    };
    setWalls((value) => [...value, wall]);
    setSelected({ type: "wall", id: wall.id });
    setWallPoints([]);
    setTool("select");
  }

  function duplicateSource(source: NoiseSource) {
    const duplicate: NoiseSource = {
      ...source,
      id: crypto.randomUUID(),
      label: `S-${String(sources.length + 1).padStart(2, "0")}`,
      x: Math.min(0.98, source.x + 24 / detailSize.width),
      y: Math.min(0.98, source.y + 24 / detailSize.height),
    };
    setSources((value) => [...value, duplicate]);
    setSelected({ type: "source", id: duplicate.id });
  }

  function deleteSelected() {
    if (!selected) return;
    if (selected.type === "source") setSources((value) => value.filter((item) => item.id !== selected.id));
    if (selected.type === "wall") setWalls((value) => value.filter((item) => item.id !== selected.id));
    if (selected.type === "nsr") setNsrs((value) => value.filter((item) => item.id !== selected.id));
    if (selected.type === "detail") setPlacement(null);
    setSelected(null);
  }

  const selectedSource = selected?.type === "source" ? sources.find((item) => item.id === selected.id) : undefined;
  const selectedWall = selected?.type === "wall" ? walls.find((item) => item.id === selected.id) : undefined;
  const selectedNsr = selected?.type === "nsr" ? nsrs.find((item) => item.id === selected.id) : undefined;
  const selectedPaths = selectedNsr ? paths.filter((path) => path.nsrId === selectedNsr.id) : [];

  function realLength(a: Point, b: Point, ppm = detailPpm) {
    if (!ppm) return null;
    return Math.hypot((b.x - a.x) * detailSize.width, (b.y - a.y) * detailSize.height) / ppm;
  }

  function wallLength(wall: AcousticWall) {
    const points = wall.points.length ? wall.points : [wall.a, wall.b];
    if (!detailPpm) return null;
    return points.slice(1).reduce((total, point, index) => total + (realLength(points[index], point) ?? 0), 0);
  }

  const stageReady = stage === "detail" ? detailPpm > 0 : sitePpm > 0;
  const workflowReady = detailPpm > 0 && sources.length > 0 && sitePpm > 0 && !!placement && nsrs.length > 0;

  return (
    <>
      <div className="page-heading plan-heading">
        <div><p className="eyebrow">Linked geometry / Detail + receptor plan</p><h1>Model close-up. Assess wide-area.</h1><p>Build sources and barriers on a detailed drawing, then place that complete model into a wider drawing containing the NSRs.</p></div>
        <div className={`drawing-status ${workflowReady ? "ready" : ""}`}><span>TWO-DRAWING MODEL</span><strong>{workflowReady ? `${paths.length} mapped propagation paths` : stage === "detail" ? "Build the detail model" : "Locate the detail and NSRs"}</strong><small>{sources.length} sources · {walls.length} walls · {nsrs.length} NSRs</small></div>
      </div>

      <div className="drawing-stage-switch" role="tablist" aria-label="Drawing model stages">
        <button className={stage === "detail" ? "active" : ""} onClick={() => switchStage("detail")}><span>01</span><b>Detail model</b><small>Sources, walls and levels</small><i className={detailPpm && sources.length ? "done" : ""} /></button>
        <span className="stage-link">→</span>
        <button className={stage === "site" ? "active" : ""} onClick={() => switchStage("site")}><span>02</span><b>Receptor plan</b><small>Placed detail and NSRs</small><i className={sitePpm && placement && nsrs.length ? "done" : ""} /></button>
      </div>

      <div className={`plan-workspace linked-workspace ${focusView ? "focus-view" : ""}`}>
        <aside className="plan-tools card">
          <div className="card-header"><div><p className="eyebrow">{stage === "detail" ? "Detailed arrangement" : "Wider site context"}</p><h2>{stage === "detail" ? "Source geometry" : "Receptor geometry"}</h2></div></div>
          <input ref={detailInputRef} className="visually-hidden" type="file" accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void loadFile("detail", file); }} />
          <input ref={siteInputRef} className="visually-hidden" type="file" accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void loadFile("site", file); }} />
          <button className="import-button" onClick={() => activeInputRef.current?.click()}><span>↑</span><b>{activeSource ? `Replace ${stage} drawing` : `Import ${stage} drawing`}</b><small>PDF, PNG, JPEG or WebP</small></button>
          <div className="tool-list" role="group" aria-label="Drawing tools">
            <ToolButton active={tool === "select"} icon="↖" label="Select" shortcut="V" onClick={() => { setTool("select"); setWallPoints([]); }} />
            <ToolButton active={tool === "calibrate"} icon="↔" label="Set scale" shortcut="S" onClick={() => { setTool("calibrate"); stage === "detail" ? setDetailCalibration([]) : setSiteCalibration([]); stage === "detail" ? setDetailPpm(0) : setSitePpm(0); setWallPoints([]); }} />
            {stage === "detail" ? <>
              <ToolButton active={tool === "source"} icon="▰" label="3D noise source" shortcut="N" disabled={!detailPpm} onClick={() => setTool("source")} />
              <ToolButton active={tool === "wall"} icon="╱" label="Acoustic wall" shortcut="W" disabled={!detailPpm} onClick={() => { setTool("wall"); setWallPoints([]); setSelected(null); }} />
            </> : <>
              <ToolButton active={tool === "detail"} icon="▣" label={placement ? "Move detail model" : "Place detail model"} shortcut="D" disabled={!sitePpm || !detailSource || !sources.length} onClick={() => setTool("detail")} />
              <ToolButton active={tool === "nsr"} icon="◎" label="Place NSR" shortcut="R" disabled={!sitePpm} onClick={() => setTool("nsr")} />
            </>}
          </div>
          <div className="workflow-hint"><span>{tool === "wall" ? wallPoints.length + 1 : tool === "calibrate" ? "2" : "•"}</span><p>{tool === "calibrate" ? "Select two points with a known real distance." : tool === "source" ? "Click the equipment centre, then define its 3D dimensions." : tool === "wall" ? "Click each change of direction. Finish when the full wall line is drawn." : tool === "detail" ? "Click where the centre of the detail model belongs." : tool === "nsr" ? "Click the NSR location on the wider plan." : "Select and drag sources, complete walls, the linked detail or NSRs to reposition them."}</p></div>
          {tool === "wall" && <div className="wall-draft-controls"><button className="button primary" disabled={wallPoints.length < 2} onClick={finishWall}>Finish wall</button><button className="text-button" disabled={!wallPoints.length} onClick={() => setWallPoints((points) => points.slice(0, -1))}>Undo point</button><small>{wallPoints.length} point{wallPoints.length === 1 ? "" : "s"} selected</small></div>}
          <div className="object-counts three"><span><b>{sources.length}</b> sources</span><span><b>{walls.length}</b> walls</span><span><b>{nsrs.length}</b> NSRs</span></div>
          <button className="text-button danger" onClick={stage === "detail" ? resetDetailGeometry : resetSiteGeometry}>Clear {stage} geometry</button>
        </aside>

        <section className="drawing-card">
          <div className="drawing-toolbar"><div><strong>{activeSource?.name ?? `No ${stage} drawing selected`}</strong>{activeSource && <small>{activeSource.kind === "pdf" ? `PDF · page ${activePage} of ${activePageCount}` : "Raster image"}</small>}</div><div className="drawing-controls">{tool === "wall" && wallPoints.length >= 2 && <button className="finish-wall-toolbar" onClick={finishWall}>Finish wall</button>}{activeSource?.kind === "pdf" && <><button disabled={activePage <= 1} onClick={() => changePage(-1)}>←</button><span>{activePage} / {activePageCount}</span><button disabled={activePage >= activePageCount} onClick={() => changePage(1)}>→</button></>}<label><span>Zoom</span><input aria-label="Drawing zoom" type="range" min="35" max="180" value={activeZoom} onChange={(event) => stage === "detail" ? setDetailZoom(Number(event.target.value)) : setSiteZoom(Number(event.target.value))} /><output>{activeZoom}%</output></label><button className="focus-view-button" onClick={() => setFocusView((value) => !value)}>{focusView ? "Exit large view" : "Large view"}</button></div></div>
          <div className={`drawing-viewport tool-${tool}`} onDragOver={(event) => event.preventDefault()} onDrop={(event: DragEvent<HTMLDivElement>) => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) void loadFile(stage, file); }}>
            {!activeSource && <div className="drawing-empty" onClick={() => activeInputRef.current?.click()} role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter") activeInputRef.current?.click(); }}><span className="empty-plan-mark">＋</span><h2>Drop the {stage === "detail" ? "detail" : "wider site"} drawing here</h2><p>{stage === "detail" ? "Use the close-up plan where equipment and barriers can be drawn accurately." : "Use the wider plan containing surrounding noise-sensitive receptors."}</p><button className="button primary">Choose a file</button><small>Your drawing stays in this browser session.</small></div>}
            {activeSource && <div ref={planSurfaceRef} className={`plan-surface ${movingGeometry ? "moving-geometry" : ""}`} tabIndex={0} style={{ width: displaySize.width, height: displaySize.height }} onPointerDown={handlePlanPointer} onKeyDown={(event) => { if (tool === "wall" && event.key === "Enter" && wallPoints.length >= 2) finishWall(); if (tool === "wall" && event.key === "Escape") setWallPoints([]); }} onPointerMove={moveGeometry} onPointerUp={endGeometryMove} onPointerCancel={endGeometryMove} onPointerLeave={() => { if (!dragRef.current) setHoverPoint(null); }}>
              <canvas ref={activeCanvasRef} className="plan-canvas" /><div className="drawing-wash" />
              {activeCalibration.map((point, index) => <span key={index} className="calibration-point" style={{ left: point.x * displaySize.width, top: point.y * displaySize.height }}>{index + 1}</span>)}
              {activeCalibration.length === 2 && <Line className="calibration-line" a={activeCalibration[0]} b={activeCalibration[1]} size={displaySize} label={activePpm ? `${activeKnownDistance} m` : "Known distance"} />}
              {stage === "detail" && <>
                {sources.map((source) => <SourceBlock key={source.id} source={source} size={displaySize} ppm={detailPpm} zoom={detailZoom} selected={selected?.id === source.id} onPointerDown={(event) => beginGeometryMove(event, "source", source.id)} onClick={() => { setSelected({ type: "source", id: source.id }); setTool("select"); }} />)}
                {walls.flatMap((wall) => { const points = wall.points.length ? wall.points : [wall.a, wall.b]; return points.slice(1).map((point, index) => <Line key={`${wall.id}-${index}`} className={`wall-object ${selected?.id === wall.id ? "selected" : ""}`} a={points[index]} b={point} size={displaySize} label={index === 0 ? `${wall.label} · ${wallLength(wall)?.toFixed(1) ?? "—"} m · ${wall.baseLevel + wall.height} m top` : wall.label} onPointerDown={(event) => beginGeometryMove(event, "wall", wall.id)} onClick={() => { setSelected({ type: "wall", id: wall.id }); setTool("select"); }} />); })}
                {selectedWall && (selectedWall.points.length ? selectedWall.points : [selectedWall.a, selectedWall.b]).map((point, index) => <button key={index} className="wall-vertex" style={{ left: point.x * displaySize.width, top: point.y * displaySize.height }} onPointerDown={(event) => beginGeometryMove(event, "wall-point", selectedWall.id, index)} aria-label={`Move ${selectedWall.label} point ${index + 1}`}>{index + 1}</button>)}
                {wallPoints.slice(1).map((point, index) => <Line key={index} className="wall-preview wall-preview-fixed" a={wallPoints[index]} b={point} size={displaySize} label={`Point ${index + 2}`} />)}
                {wallPoints.map((point, index) => <span key={index} className="wall-draft-point" style={{ left: point.x * displaySize.width, top: point.y * displaySize.height }}>{index + 1}</span>)}
                {wallPoints.length > 0 && hoverPoint && <Line className="wall-preview" a={wallPoints[wallPoints.length - 1]} b={hoverPoint} size={displaySize} label="Next point" />}
              </>}
              {stage === "site" && <>
                {placement && <button className={`detail-placement ${selected?.type === "detail" ? "selected" : ""}`} style={{ left: placement.x * displaySize.width, top: placement.y * displaySize.height, width: Math.max(65, placement.width * sitePpm * siteZoom / 100), height: Math.max(50, placement.depth * sitePpm * siteZoom / 100), transform: `translate(-50%,-50%) rotate(${placement.rotation}deg)`, backgroundImage: detailPreview ? `url(${detailPreview})` : undefined }} onPointerDown={(event) => beginGeometryMove(event, "detail")} onClick={(event) => { event.stopPropagation(); setSelected({ type: "detail" }); setTool("select"); }}><span>DETAIL MODEL</span><small>{sources.length} sources · {walls.length} walls</small></button>}
                {mappedSources.map((source) => <span key={source.id} className="mapped-source" style={{ left: source.siteX * displaySize.width, top: source.siteY * displaySize.height }} title={`${source.label} mapped from detail`} />)}
                {(selectedNsr ? selectedPaths : nsrs.map((nsr) => paths.filter((path) => path.nsrId === nsr.id).sort((a, b) => a.horizontalDistance - b.horizontalDistance)[0]).filter((path): path is PathDatum => Boolean(path))).map((path) => { const source = mappedSources.find((item) => item.id === path.sourceId); const nsr = nsrs.find((item) => item.id === path.nsrId); return source && nsr ? <Line key={`${path.sourceId}-${path.nsrId}`} className="path-object" a={{ x: source.siteX, y: source.siteY }} b={nsr} size={displaySize} label={`${path.horizontalDistance.toFixed(1)} m`} /> : null; })}
                {nsrs.map((nsr) => <button key={nsr.id} className={`nsr-marker ${selected?.id === nsr.id ? "selected" : ""}`} style={{ left: nsr.x * displaySize.width, top: nsr.y * displaySize.height }} onPointerDown={(event) => beginGeometryMove(event, "nsr", nsr.id)} onClick={() => { setSelected({ type: "nsr", id: nsr.id }); setTool("select"); }}><i /><b>{nsr.label}</b><small>{nsr.height.toFixed(1)} m</small></button>)}
              </>}
              {rendering && <div className="rendering-state">Rendering drawing…</div>}
            </div>}
          </div>
          {error && <div className="drawing-error"><span>!</span>{error}</div>}
          <div className="drawing-footer"><span><i className={stageReady ? "ok" : ""} /> {stageReady ? `Calibrated · 1 m = ${activePpm.toFixed(2)} px` : "Drawing not calibrated"}</span><span>{stage === "detail" ? "Local equipment datum" : `${paths.length} source-to-NSR paths derived`}</span></div>
        </section>

        <aside className="properties-panel card">
          {tool === "calibrate" && <CalibrationPanel points={activeCalibration} pixels={calibrationPixels} distance={activeKnownDistance} calibrated={activePpm > 0} onDistance={(value) => stage === "detail" ? setDetailDistance(value) : setSiteDistance(value)} onApply={applyScale} />}
          {selectedSource && <SourceProperties source={selectedSource} onChange={(patch) => updateSource(selectedSource.id, patch)} onDuplicate={() => duplicateSource(selectedSource)} onDelete={deleteSelected} />}
          {selectedWall && <WallProperties wall={selectedWall} length={wallLength(selectedWall)} onChange={(patch) => updateWall(selectedWall.id, patch)} onDelete={deleteSelected} />}
          {selected?.type === "detail" && placement && <><div className="card-header"><div><p className="eyebrow">Linked detail model</p><h2>Placed footprint</h2></div><span className="property-icon detail">▣</span></div><p className="property-intro">The entire detailed drawing, including its sources and walls, is registered on the wider plan.</p><div className="property-pair"><NumberField label="Width" value={placement.width} unit="m" min={0.5} onChange={(width) => setPlacement({ ...placement, width })} /><NumberField label="Depth" value={placement.depth} unit="m" min={0.5} onChange={(depth) => setPlacement({ ...placement, depth })} /></div><NumberField label="Rotation" value={placement.rotation} unit="°" step={1} onChange={(rotation) => setPlacement({ ...placement, rotation })} /><div className="linked-model-card" style={{ backgroundImage: detailPreview ? `url(${detailPreview})` : undefined }}><span>{sources.length} 3D sources</span><span>{walls.length} barriers</span></div><button className="text-button danger" onClick={deleteSelected}>Remove detail from site plan</button></>}
          {selectedNsr && <><div className="card-header"><div><p className="eyebrow">Noise-sensitive receptor</p><h2>{selectedNsr.label}</h2></div><span className="property-icon nsr">◎</span></div><label className="property-field"><span>Reference</span><input value={selectedNsr.label} onChange={(event) => updateNsr(selectedNsr.id, { label: event.target.value })} /></label><label className="property-field"><span>Receptor type</span><select value={selectedNsr.receptorType} onChange={(event) => updateNsr(selectedNsr.id, { receptorType: event.target.value as Nsr["receptorType"] })}><option>Dwelling</option><option>School</option><option>Office</option><option>Other</option></select></label><NumberField label="Assessment height" value={selectedNsr.height} unit="m" min={0} onChange={(height) => updateNsr(selectedNsr.id, { height })} /><label className="property-field facade-control"><span>Façade reflection</span><button type="button" className={selectedNsr.facadeReflection ? "active" : ""} onClick={() => updateNsr(selectedNsr.id, { facadeReflection: !selectedNsr.facadeReflection })}>{selectedNsr.facadeReflection ? "+3 dB enabled" : "Not applied"}</button></label>{selectedPaths.length > 0 && <div className="path-list"><b>Mapped source paths</b>{selectedPaths.sort((a, b) => a.horizontalDistance - b.horizontalDistance).map((path) => <span key={path.sourceId}><i>{path.sourceLabel}</i><strong>{path.horizontalDistance.toFixed(1)} m</strong><small>{path.slantDistance.toFixed(1)} m 3D</small></span>)}</div>}<button className="text-button danger" onClick={deleteSelected}>Delete receptor</button></>}
          {!selectedSource && !selectedWall && !selectedNsr && selected?.type !== "detail" && tool !== "calibrate" && <div className="properties-empty"><span>↖</span><h2>Nothing selected</h2><p>{stage === "detail" ? "Select a 3D source or wall to edit its footprint, elevation and acoustic properties." : "Select the placed detail model or an NSR to edit its position and height."}</p></div>}
        </aside>
      </div>

      <div className="plan-summary-bar linked-summary"><div><span className={detailPpm ? "complete" : ""}>1 <b>Detail scale</b></span><i /><span className={sources.length ? "complete" : ""}>2 <b>3D sources</b></span><i /><span className={placement ? "complete" : ""}>3 <b>Site link</b></span><i /><span className={nsrs.length ? "complete" : ""}>4 <b>NSRs</b></span></div>{stage === "detail" ? <button className="button primary" disabled={!detailPpm || !sources.length} onClick={() => switchStage("site")}>Continue to receptor plan →</button> : <button className="button primary" disabled={!workflowReady} onClick={onContinue}>Use mapped geometry →</button>}</div>
    </>
  );
}

function CalibrationPanel({ points, pixels, distance, calibrated, onDistance, onApply }: { points: Point[]; pixels: number; distance: number; calibrated: boolean; onDistance: (value: number) => void; onApply: () => void }) {
  return <><div className="card-header"><div><p className="eyebrow">Drawing calibration</p><h2>Two-point scale</h2></div><span className="property-icon">↔</span></div><ol className="calibration-steps"><li className={points.length >= 1 ? "done" : "active"}><span>1</span>Select the first known point</li><li className={points.length >= 2 ? "done" : points.length === 1 ? "active" : ""}><span>2</span>Select the second known point</li><li className={calibrated ? "done" : points.length === 2 ? "active" : ""}><span>3</span>Enter the real distance</li></ol><NumberField label="Known distance" value={distance} unit="m" min={0.1} onChange={onDistance} /><div className="calibration-readout"><span>Measured on drawing</span><b>{pixels ? `${pixels.toFixed(1)} px` : "Select two points"}</b></div><button className="button primary wide" disabled={points.length !== 2 || distance <= 0} onClick={onApply}>Apply drawing scale</button><p className="helper">Choose verified points as far apart as practical to reduce scaling error.</p></>;
}

function SourceProperties({ source, onChange, onDuplicate, onDelete }: { source: NoiseSource; onChange: (patch: Partial<NoiseSource>) => void; onDuplicate: () => void; onDelete: () => void }) {
  return <><div className="card-header"><div><p className="eyebrow">Three-dimensional source</p><h2>{source.label}</h2></div><span className="property-icon source">▰</span></div><label className="property-field"><span>Source reference</span><input value={source.label} onChange={(event) => onChange({ label: event.target.value })} /></label><label className="property-field"><span>Mounting</span><select value={source.mounting} onChange={(event) => onChange({ mounting: event.target.value as NoiseSource["mounting"] })}><option>Ground</option><option>Roof</option><option>Platform</option><option>Other</option></select></label><div className="property-pair"><NumberField label="Block width" value={source.width} unit="m" min={0.1} onChange={(width) => onChange({ width })} /><NumberField label="Block depth" value={source.depth} unit="m" min={0.1} onChange={(depth) => onChange({ depth })} /></div><div className="property-pair"><NumberField label="Block height" value={source.height} unit="m" min={0.1} onChange={(height) => onChange({ height })} /><NumberField label="Base above level" value={source.baseLevel} unit="m" min={0} onChange={(baseLevel) => onChange({ baseLevel })} /></div><NumberField label="Plan rotation" value={source.rotation} unit="°" step={1} onChange={(rotation) => onChange({ rotation })} /><label className="property-field"><span>Acoustic centre height</span><div className="segment-control" role="group" aria-label="Acoustic centre height mode"><button type="button" className={source.centreHeightOverride === null ? "active" : ""} onClick={() => onChange({ centreHeightOverride: null })}>Auto · half block height</button><button type="button" className={source.centreHeightOverride !== null ? "active" : ""} onClick={() => onChange({ centreHeightOverride: source.centreHeightOverride ?? sourceCentreHeight(source) })}>Override</button></div></label>{source.centreHeightOverride !== null && <NumberField label="Override centre height" value={source.centreHeightOverride} unit="m" min={0} onChange={(centreHeightOverride) => onChange({ centreHeightOverride })} />}<div className="elevation-readout"><span><small>Source centre</small><b>{sourceCentreHeight(source).toFixed(2)} m</b></span><span><small>Top elevation</small><b>{(source.baseLevel + source.height).toFixed(2)} m</b></span></div><p className="helper">{source.centreHeightOverride === null ? "The 3D propagation path uses the acoustic centre at half the block height above its base level." : "The 3D propagation path uses the overridden acoustic centre height, ignoring block height and base level."}</p><div className="source-property-actions"><button className="button ghost" onClick={onDuplicate}>Duplicate identical source</button><button className="text-button danger" onClick={onDelete}>Delete noise source</button></div></>;
}

function WallProperties({ wall, length, onChange, onDelete }: { wall: AcousticWall; length: number | null; onChange: (patch: Partial<AcousticWall>) => void; onDelete: () => void }) {
  return <><div className="card-header"><div><p className="eyebrow">Acoustic wall</p><h2>{wall.label}</h2></div><span className="property-icon wall">╱</span></div><label className="property-field"><span>Reference</span><input value={wall.label} onChange={(event) => onChange({ label: event.target.value })} /></label><label className="property-field"><span>Construction</span><select value={wall.construction} onChange={(event) => { const construction = event.target.value; onChange({ construction, ...materials[construction as keyof typeof materials] }); }}>{Object.keys(materials).map((material) => <option key={material}>{material}</option>)}</select></label><div className="property-pair"><NumberField label="Height" value={wall.height} unit="m" min={0.1} onChange={(height) => onChange({ height })} /><NumberField label="Base above level" value={wall.baseLevel} unit="m" min={0} onChange={(baseLevel) => onChange({ baseLevel })} /></div><label className="property-field"><span>Plan length</span><output>{length ? `${length.toFixed(2)} m` : "Set drawing scale"}</output></label><label className="property-field"><span>Incident face</span><select value={wall.surface} onChange={(event) => onChange({ surface: event.target.value as AcousticWall["surface"] })}><option>Absorptive</option><option>Reflective</option><option>Mixed</option></select></label><div className="property-pair"><NumberField label="DLα" value={wall.absorptionIndex} unit="dB" min={0} step={1} onChange={(absorptionIndex) => onChange({ absorptionIndex })} /><NumberField label="DLR" value={wall.insulationIndex} unit="dB" min={0} step={1} onChange={(insulationIndex) => onChange({ insulationIndex })} /></div><div className="elevation-readout"><span><small>Wall base</small><b>{wall.baseLevel.toFixed(2)} m</b></span><span><small>Wall top</small><b>{(wall.baseLevel + wall.height).toFixed(2)} m</b></span></div><button className="text-button danger" onClick={onDelete}>Delete acoustic wall</button></>;
}

function NumberField({ label, value, unit, min, step = 0.1, onChange }: { label: string; value: number; unit: string; min?: number; step?: number; onChange: (value: number) => void }) {
  return <label className="property-field"><span>{label}</span><div><input type="number" min={min} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} /><em>{unit}</em></div></label>;
}

function ToolButton({ active, icon, label, shortcut, disabled, onClick }: { active: boolean; icon: string; label: string; shortcut: string; disabled?: boolean; onClick: () => void }) {
  return <button className={active ? "active" : ""} disabled={disabled} onClick={onClick}><span>{icon}</span><b>{label}</b><small>{shortcut}</small></button>;
}

function SourceBlock({ source, size, ppm, zoom, selected, onPointerDown, onClick }: { source: NoiseSource; size: { width: number; height: number }; ppm: number; zoom: number; selected: boolean; onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void; onClick: () => void }) {
  const width = Math.max(28, source.width * ppm * zoom / 100);
  const depth = Math.max(22, source.depth * ppm * zoom / 100);
  const rise = Math.min(36, Math.max(8, source.height * 7));
  const style = { left: source.x * size.width, top: source.y * size.height, width, height: depth, transform: `translate(-50%,-50%) rotate(${source.rotation}deg)`, "--block-rise": `${rise}px` } as CSSProperties;
  return <button className={`source-block ${selected ? "selected" : ""}`} style={style} onPointerDown={onPointerDown} onClick={(event) => { event.stopPropagation(); onClick(); }}><i /><b>{source.label}</b><small>{source.baseLevel.toFixed(1)}–{(source.baseLevel + source.height).toFixed(1)} m</small></button>;
}

function Line({ a, b, size, label, className, onPointerDown, onClick }: { a: Point; b: Point; size: { width: number; height: number }; label: string; className: string; onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void; onClick?: () => void }) {
  const dx = (b.x - a.x) * size.width;
  const dy = (b.y - a.y) * size.height;
  const length = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  return <button type="button" className={className} style={{ left: a.x * size.width, top: a.y * size.height, width: length, transform: `rotate(${angle}deg)` }} onPointerDown={(event) => { event.stopPropagation(); onPointerDown?.(event); }} onClick={(event) => { event.stopPropagation(); onClick?.(); }} aria-label={label}><i /><span>{label}</span></button>;
}
