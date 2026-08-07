"use client";

import { useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

type Point = { x: number; y: number };
type Tool = "select" | "calibrate" | "nsr" | "wall";

export type Nsr = {
  id: string;
  label: string;
  x: number;
  y: number;
  height: number;
  receptorType: "Dwelling" | "School" | "Office" | "Other";
};

export type AcousticWall = {
  id: string;
  label: string;
  a: Point;
  b: Point;
  height: number;
  construction: string;
  surface: "Absorptive" | "Reflective" | "Mixed";
  absorptionIndex: number;
  insulationIndex: number;
};

export type PlanSummary = {
  fileName: string;
  fileType: "PDF" | "Image" | "None";
  page: number;
  pageCount: number;
  calibrated: boolean;
  pixelsPerMetre: number;
  nsrs: Nsr[];
  walls: AcousticWall[];
};

type PlanSource =
  | { kind: "pdf"; document: PDFDocumentProxy; name: string }
  | { kind: "image"; url: string; name: string };

const materials = {
  "Timber absorptive cassette": { surface: "Absorptive" as const, absorptionIndex: 8, insulationIndex: 25 },
  "Steel absorptive cassette": { surface: "Absorptive" as const, absorptionIndex: 11, insulationIndex: 30 },
  "Dense timber fence": { surface: "Reflective" as const, absorptionIndex: 1, insulationIndex: 20 },
  "Precast concrete": { surface: "Reflective" as const, absorptionIndex: 0, insulationIndex: 35 },
  "Custom construction": { surface: "Mixed" as const, absorptionIndex: 4, insulationIndex: 25 },
};

const emptySummary: PlanSummary = {
  fileName: "No drawing imported",
  fileType: "None",
  page: 1,
  pageCount: 1,
  calibrated: false,
  pixelsPerMetre: 0,
  nsrs: [],
  walls: [],
};

export function PlanWorkspace({ onChange, onContinue }: { onChange: (summary: PlanSummary) => void; onContinue: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<PlanSource | null>(null);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [planSize, setPlanSize] = useState({ width: 1200, height: 780 });
  const [zoom, setZoom] = useState(72);
  const [tool, setTool] = useState<Tool>("select");
  const [calibration, setCalibration] = useState<Point[]>([]);
  const [knownDistance, setKnownDistance] = useState(20);
  const [pixelsPerMetre, setPixelsPerMetre] = useState(0);
  const [nsrs, setNsrs] = useState<Nsr[]>([]);
  const [walls, setWalls] = useState<AcousticWall[]>([]);
  const [wallStart, setWallStart] = useState<Point | null>(null);
  const [hoverPoint, setHoverPoint] = useState<Point | null>(null);
  const [selected, setSelected] = useState<{ type: "nsr" | "wall"; id: string } | null>(null);
  const [error, setError] = useState("");
  const [rendering, setRendering] = useState(false);

  const displaySize = useMemo(() => ({
    width: Math.max(520, planSize.width * zoom / 100),
    height: Math.max(340, planSize.height * zoom / 100),
  }), [planSize, zoom]);

  const calibrationPixels = useMemo(() => {
    if (calibration.length !== 2) return 0;
    return Math.hypot(
      (calibration[1].x - calibration[0].x) * planSize.width,
      (calibration[1].y - calibration[0].y) * planSize.height,
    );
  }, [calibration, planSize]);

  useEffect(() => {
    onChange(source ? {
      fileName: source.name,
      fileType: source.kind === "pdf" ? "PDF" : "Image",
      page,
      pageCount,
      calibrated: pixelsPerMetre > 0,
      pixelsPerMetre,
      nsrs,
      walls,
    } : emptySummary);
  }, [source, page, pageCount, pixelsPerMetre, nsrs, walls, onChange]);

  useEffect(() => {
    let cancelled = false;
    async function render() {
      const canvas = canvasRef.current;
      if (!canvas || !source) return;
      setRendering(true);
      try {
        if (source.kind === "pdf") {
          const pdfPage = await source.document.getPage(page);
          const base = pdfPage.getViewport({ scale: 1 });
          const scale = Math.min(2, 1500 / base.width);
          const viewport = pdfPage.getViewport({ scale });
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          const context = canvas.getContext("2d", { alpha: false });
          if (!context) throw new Error("Canvas rendering is not available.");
          await pdfPage.render({ canvas, canvasContext: context, viewport }).promise;
          if (!cancelled) setPlanSize({ width: canvas.width, height: canvas.height });
        } else {
          const image = new Image();
          image.onload = () => {
            if (cancelled) return;
            const scale = Math.min(1, 1800 / image.naturalWidth);
            canvas.width = Math.round(image.naturalWidth * scale);
            canvas.height = Math.round(image.naturalHeight * scale);
            const context = canvas.getContext("2d", { alpha: false });
            if (!context) return;
            context.fillStyle = "#fff";
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            setPlanSize({ width: canvas.width, height: canvas.height });
            setRendering(false);
          };
          image.onerror = () => { setError("This image could not be rendered. Try PNG, JPEG or WebP."); setRendering(false); };
          image.src = source.url;
          return;
        }
        if (!cancelled) setRendering(false);
      } catch (reason) {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : "The drawing could not be rendered.");
          setRendering(false);
        }
      }
    }
    void render();
    return () => { cancelled = true; };
  }, [source, page]);

  async function loadFile(file: File) {
    setError("");
    if (source?.kind === "image") URL.revokeObjectURL(source.url);
    resetGeometry();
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

  function resetGeometry() {
    setCalibration([]);
    setPixelsPerMetre(0);
    setNsrs([]);
    setWalls([]);
    setWallStart(null);
    setSelected(null);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const file = event.dataTransfer.files[0];
    if (file) void loadFile(file);
  }

  function pointFromEvent(event: PointerEvent<HTMLDivElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  }

  function handlePlanPointer(event: PointerEvent<HTMLDivElement>) {
    if (!source) return;
    const point = pointFromEvent(event);
    setError("");
    if (tool === "calibrate") {
      setCalibration((current) => current.length >= 2 ? [point] : [...current, point]);
      setPixelsPerMetre(0);
      return;
    }
    if (tool === "nsr") {
      const next = nsrs.length + 1;
      const nsr: Nsr = { id: crypto.randomUUID(), label: `NSR-${String(next).padStart(2, "0")}`, x: point.x, y: point.y, height: 1.5, receptorType: "Dwelling" };
      setNsrs((current) => [...current, nsr]);
      setSelected({ type: "nsr", id: nsr.id });
      return;
    }
    if (tool === "wall") {
      if (!wallStart) { setWallStart(point); return; }
      const material = materials["Timber absorptive cassette"];
      const wall: AcousticWall = {
        id: crypto.randomUUID(), label: `AW-${String(walls.length + 1).padStart(2, "0")}`,
        a: wallStart, b: point, height: 3, construction: "Timber absorptive cassette",
        surface: material.surface, absorptionIndex: material.absorptionIndex, insulationIndex: material.insulationIndex,
      };
      setWalls((current) => [...current, wall]);
      setSelected({ type: "wall", id: wall.id });
      setWallStart(null);
      return;
    }
    setSelected(null);
  }

  function setScale() {
    if (calibrationPixels <= 0 || knownDistance <= 0) return;
    setPixelsPerMetre(calibrationPixels / knownDistance);
    setTool("select");
  }

  function changePage(delta: number) {
    if (calibration.length || nsrs.length || walls.length) {
      setError("Clear the current geometry before changing PDF pages.");
      return;
    }
    setPage((current) => Math.min(pageCount, Math.max(1, current + delta)));
  }

  function updateNsr(id: string, patch: Partial<Nsr>) {
    setNsrs((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  }

  function updateWall(id: string, patch: Partial<AcousticWall>) {
    setWalls((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  }

  function chooseConstruction(wall: AcousticWall, construction: string) {
    const material = materials[construction as keyof typeof materials];
    updateWall(wall.id, { construction, ...material });
  }

  function deleteSelected() {
    if (!selected) return;
    if (selected.type === "nsr") setNsrs((current) => current.filter((item) => item.id !== selected.id));
    else setWalls((current) => current.filter((item) => item.id !== selected.id));
    setSelected(null);
  }

  const selectedNsr = selected?.type === "nsr" ? nsrs.find((item) => item.id === selected.id) : undefined;
  const selectedWall = selected?.type === "wall" ? walls.find((item) => item.id === selected.id) : undefined;

  function realLength(a: Point, b: Point) {
    if (!pixelsPerMetre) return null;
    const pixels = Math.hypot((b.x - a.x) * planSize.width, (b.y - a.y) * planSize.height);
    return pixels / pixelsPerMetre;
  }

  return (
    <>
      <div className="page-heading plan-heading">
        <div><p className="eyebrow">Site geometry / Drawing workspace</p><h1>Build the model on the drawing.</h1><p>Import a PDF or image, calibrate it from two known points, then place receptors and draw acoustic walls at real dimensions.</p></div>
        <div className={`drawing-status ${pixelsPerMetre ? "ready" : ""}`}><span>{source ? source.kind.toUpperCase() : "STEP 01"}</span><strong>{pixelsPerMetre ? "Drawing calibrated" : source ? "Set the drawing scale" : "Import a site plan"}</strong><small>{pixelsPerMetre ? `${pixelsPerMetre.toFixed(2)} drawing px / metre` : "PDF · PNG · JPEG · WebP"}</small></div>
      </div>

      <div className="plan-workspace">
        <aside className="plan-tools card">
          <div className="card-header"><div><p className="eyebrow">Geometry tools</p><h2>Draw & locate</h2></div></div>
          <input ref={fileInputRef} className="visually-hidden" type="file" accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void loadFile(file); }} />
          <button className="import-button" onClick={() => fileInputRef.current?.click()}><span>↑</span><b>{source ? "Replace drawing" : "Import drawing"}</b><small>PDF, PNG, JPEG or WebP</small></button>
          <div className="tool-list" role="group" aria-label="Drawing tools">
            <ToolButton active={tool === "select"} icon="↖" label="Select" shortcut="V" onClick={() => { setTool("select"); setWallStart(null); }} />
            <ToolButton active={tool === "calibrate"} icon="↔" label="Set scale" shortcut="S" onClick={() => { setTool("calibrate"); setCalibration([]); setPixelsPerMetre(0); setWallStart(null); }} />
            <ToolButton active={tool === "nsr"} icon="◎" label="Place NSR" shortcut="R" disabled={!pixelsPerMetre} onClick={() => { setTool("nsr"); setWallStart(null); }} />
            <ToolButton active={tool === "wall"} icon="╱" label="Acoustic wall" shortcut="W" disabled={!pixelsPerMetre} onClick={() => setTool("wall")} />
          </div>
          <div className="workflow-hint"><span>{tool === "calibrate" ? "2" : tool === "wall" ? wallStart ? "2" : "1" : "•"}</span><p>{tool === "calibrate" ? "Select two points with a known distance between them." : tool === "nsr" ? "Click each noise-sensitive receptor on the drawing." : tool === "wall" ? wallStart ? "Click the wall end point." : "Click the wall start point." : "Select a receptor or wall to edit its properties."}</p></div>
          <div className="object-counts"><span><b>{nsrs.length}</b> NSRs</span><span><b>{walls.length}</b> walls</span></div>
          <button className="text-button danger" disabled={!calibration.length && !nsrs.length && !walls.length} onClick={resetGeometry}>Clear drawing geometry</button>
        </aside>

        <section className="drawing-card">
          <div className="drawing-toolbar">
            <div><strong>{source?.name ?? "No drawing selected"}</strong>{source && <small>{source.kind === "pdf" ? `PDF · page ${page} of ${pageCount}` : "Raster image"}</small>}</div>
            <div className="drawing-controls">
              {source?.kind === "pdf" && <><button disabled={page <= 1} onClick={() => changePage(-1)}>←</button><span>{page} / {pageCount}</span><button disabled={page >= pageCount} onClick={() => changePage(1)}>→</button></>}
              <label><span>Zoom</span><input aria-label="Drawing zoom" type="range" min="45" max="140" value={zoom} onChange={(event) => setZoom(Number(event.target.value))} /><output>{zoom}%</output></label>
            </div>
          </div>
          <div className={`drawing-viewport tool-${tool}`} onDragOver={(event) => event.preventDefault()} onDrop={handleDrop}>
            {!source && <div className="drawing-empty" onClick={() => fileInputRef.current?.click()} role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter") fileInputRef.current?.click(); }}><span className="empty-plan-mark">＋</span><h2>Drop a site drawing here</h2><p>Use a vector PDF, scanned plan, aerial image or marked-up photograph.</p><button className="button primary">Choose a file</button><small>Your drawing stays in this browser session.</small></div>}
            {source && <div className="plan-surface" style={{ width: displaySize.width, height: displaySize.height }} onPointerDown={handlePlanPointer} onPointerMove={(event) => setHoverPoint(pointFromEvent(event))} onPointerLeave={() => setHoverPoint(null)}>
              <canvas ref={canvasRef} className="plan-canvas" />
              <div className="drawing-wash" />
              {calibration.map((point, index) => <span key={index} className="calibration-point" style={{ left: point.x * displaySize.width, top: point.y * displaySize.height }}>{index + 1}</span>)}
              {calibration.length === 2 && <Line className="calibration-line" a={calibration[0]} b={calibration[1]} size={displaySize} label={pixelsPerMetre ? `${knownDistance} m` : "Known distance"} />}
              {nsrs.map((nsr) => <button key={nsr.id} className={`nsr-marker ${selected?.id === nsr.id ? "selected" : ""}`} style={{ left: nsr.x * displaySize.width, top: nsr.y * displaySize.height }} onPointerDown={(event) => event.stopPropagation()} onClick={() => { setSelected({ type: "nsr", id: nsr.id }); setTool("select"); }}><i /><b>{nsr.label}</b><small>{nsr.height.toFixed(1)} m</small></button>)}
              {walls.map((wall) => <Line key={wall.id} className={`wall-object ${selected?.id === wall.id ? "selected" : ""}`} a={wall.a} b={wall.b} size={displaySize} label={`${wall.label}${realLength(wall.a, wall.b) ? ` · ${realLength(wall.a, wall.b)?.toFixed(1)} m` : ""}`} onClick={() => { setSelected({ type: "wall", id: wall.id }); setTool("select"); }} />)}
              {wallStart && hoverPoint && <Line className="wall-preview" a={wallStart} b={hoverPoint} size={displaySize} label="New wall" />}
              {rendering && <div className="rendering-state">Rendering drawing…</div>}
            </div>}
          </div>
          {error && <div className="drawing-error"><span>!</span>{error}</div>}
          <div className="drawing-footer"><span><i className={pixelsPerMetre ? "ok" : ""} /> {pixelsPerMetre ? `Calibrated · 1 m = ${pixelsPerMetre.toFixed(2)} px` : "Drawing not calibrated"}</span><span>Coordinates are stored against page {page}</span></div>
        </section>

        <aside className="properties-panel card">
          {tool === "calibrate" && <>
            <div className="card-header"><div><p className="eyebrow">Drawing calibration</p><h2>Two-point scale</h2></div><span className="property-icon">↔</span></div>
            <ol className="calibration-steps"><li className={calibration.length >= 1 ? "done" : "active"}><span>1</span>Select the first known point</li><li className={calibration.length >= 2 ? "done" : calibration.length === 1 ? "active" : ""}><span>2</span>Select the second known point</li><li className={pixelsPerMetre ? "done" : calibration.length === 2 ? "active" : ""}><span>3</span>Enter the real distance</li></ol>
            <label className="property-field"><span>Known distance</span><div><input type="number" min="0.1" step="0.1" value={knownDistance} onChange={(event) => setKnownDistance(Number(event.target.value))} /><em>m</em></div></label>
            <div className="calibration-readout"><span>Measured on drawing</span><b>{calibrationPixels ? `${calibrationPixels.toFixed(1)} px` : "Select two points"}</b></div>
            <button className="button primary wide" disabled={calibration.length !== 2 || knownDistance <= 0} onClick={setScale}>Apply drawing scale</button>
            <p className="helper">For best accuracy, choose points far apart on a printed dimension, gridline or verified survey feature.</p>
          </>}
          {selectedNsr && <>
            <div className="card-header"><div><p className="eyebrow">Noise-sensitive receptor</p><h2>{selectedNsr.label}</h2></div><span className="property-icon nsr">◎</span></div>
            <label className="property-field"><span>Reference</span><input value={selectedNsr.label} onChange={(event) => updateNsr(selectedNsr.id, { label: event.target.value })} /></label>
            <label className="property-field"><span>Receptor type</span><select value={selectedNsr.receptorType} onChange={(event) => updateNsr(selectedNsr.id, { receptorType: event.target.value as Nsr["receptorType"] })}><option>Dwelling</option><option>School</option><option>Office</option><option>Other</option></select></label>
            <label className="property-field"><span>Assessment height</span><div><input type="number" min="0" max="50" step="0.1" value={selectedNsr.height} onChange={(event) => updateNsr(selectedNsr.id, { height: Number(event.target.value) })} /><em>m</em></div></label>
            <div className="coordinate-grid"><span><small>Easting from plan</small><b>{pixelsPerMetre ? `${(selectedNsr.x * planSize.width / pixelsPerMetre).toFixed(1)} m` : "—"}</b></span><span><small>Northing from plan</small><b>{pixelsPerMetre ? `${((1 - selectedNsr.y) * planSize.height / pixelsPerMetre).toFixed(1)} m` : "—"}</b></span></div>
            <button className="text-button danger" onClick={deleteSelected}>Delete receptor</button>
          </>}
          {selectedWall && <>
            <div className="card-header"><div><p className="eyebrow">Acoustic wall</p><h2>{selectedWall.label}</h2></div><span className="property-icon wall">╱</span></div>
            <label className="property-field"><span>Reference</span><input value={selectedWall.label} onChange={(event) => updateWall(selectedWall.id, { label: event.target.value })} /></label>
            <div className="property-pair"><label className="property-field"><span>Height</span><div><input type="number" min="0.5" max="20" step="0.1" value={selectedWall.height} onChange={(event) => updateWall(selectedWall.id, { height: Number(event.target.value) })} /><em>m</em></div></label><label className="property-field"><span>Plan length</span><output>{realLength(selectedWall.a, selectedWall.b)?.toFixed(1) ?? "—"} m</output></label></div>
            <label className="property-field"><span>Construction preset</span><select value={selectedWall.construction} onChange={(event) => chooseConstruction(selectedWall, event.target.value)}>{Object.keys(materials).map((name) => <option key={name}>{name}</option>)}</select></label>
            <label className="property-field"><span>Incident face</span><select value={selectedWall.surface} onChange={(event) => updateWall(selectedWall.id, { surface: event.target.value as AcousticWall["surface"] })}><option>Absorptive</option><option>Reflective</option><option>Mixed</option></select></label>
            <div className="property-pair"><label className="property-field"><span>Absorption DLα</span><div><input type="number" min="0" max="30" step="1" value={selectedWall.absorptionIndex} onChange={(event) => updateWall(selectedWall.id, { absorptionIndex: Number(event.target.value) })} /><em>dB</em></div></label><label className="property-field"><span>Insulation DLR</span><div><input type="number" min="0" max="50" step="1" value={selectedWall.insulationIndex} onChange={(event) => updateWall(selectedWall.id, { insulationIndex: Number(event.target.value) })} /><em>dB</em></div></label></div>
            <div className="standards-callout"><span>§</span><p><b>Declared product data</b>Record tested values from the manufacturer. BS EN 1793 properties support product specification; ISO 9613-2 screening still depends on source, wall and receptor geometry.</p></div>
            <button className="text-button danger" onClick={deleteSelected}>Delete acoustic wall</button>
          </>}
          {!selectedNsr && !selectedWall && tool !== "calibrate" && <div className="properties-empty"><span>↖</span><h2>Nothing selected</h2><p>Select an NSR or acoustic wall to edit its height, construction and acoustic properties.</p></div>}
        </aside>
      </div>
      <div className="plan-summary-bar"><div><span className={source ? "complete" : ""}>1 <b>Drawing</b></span><i /><span className={pixelsPerMetre ? "complete" : ""}>2 <b>Scale</b></span><i /><span className={nsrs.length ? "complete" : ""}>3 <b>NSRs</b></span><i /><span className={walls.length ? "complete" : ""}>4 <b>Barriers</b></span></div><button className="button primary" disabled={!pixelsPerMetre || !nsrs.length} onClick={onContinue}>Continue to source model →</button></div>
    </>
  );
}

function ToolButton({ active, icon, label, shortcut, disabled, onClick }: { active: boolean; icon: string; label: string; shortcut: string; disabled?: boolean; onClick: () => void }) {
  return <button className={active ? "active" : ""} disabled={disabled} onClick={onClick}><span>{icon}</span><b>{label}</b><small>{shortcut}</small></button>;
}

function Line({ a, b, size, label, className, onClick }: { a: Point; b: Point; size: { width: number; height: number }; label: string; className: string; onClick?: () => void }) {
  const dx = (b.x - a.x) * size.width;
  const dy = (b.y - a.y) * size.height;
  const length = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  return <button type="button" className={className} style={{ left: a.x * size.width, top: a.y * size.height, width: length, transform: `rotate(${angle}deg)` }} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onClick?.(); }} aria-label={label}><i /><span>{label}</span></button>;
}
