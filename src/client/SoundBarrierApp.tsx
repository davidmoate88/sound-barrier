import { useEffect, useMemo, useRef, useState } from "react";
import { AppShell, ContentHead, DataTable, StepTabs, TOOL_ORDER, type AppShellToolNavItem } from "@engcore/design-system";
import type { ResolvedIdentity } from "@engcore/auth-client";
import { emptyPlanSummary, octaveBands, PlanWorkspace, sourceCentreHeight, type PathDatum, type PlanSummary } from "./PlanWorkspace";
import { defaultSourceGroups, defaultSourceModel, emptyStudySnapshot, type SourceAcousticModel, type SourceGroup, type StudyListItem, type StudySnapshot } from "./study";
import { signInPath } from "./auth";
import { atmosphericRate, onTimeCorrection, referenceMinutes as bs4142ReferenceMinutes } from "./bs4142.mjs";

const TOOL_DOMAINS: Record<string, string> = {
  cableGrid: "https://cable.engcore.co.uk",
  protectionStudies: "https://protection.engcore.co.uk",
  gridCodeCheck: "https://gridcode.engcore.co.uk",
  atex: "https://atex.engcore.co.uk",
  pipeline: "https://pipeline.engcore.co.uk",
  cdm: "https://cdm.engcore.co.uk",
};

// `/api/me` returns the full ENGcore identity (see worker's `requireSession`
// + `c.var.identity`), so `productAccess` is already on the wire — the
// client just needs to keep it in its local type instead of narrowing it
// away, so real entitlement (direct product grant OR a covering
// organization/division grant, both flattened into `productAccess` by
// engcore-auth) can drive nav locking below.
type ClientIdentity = Pick<ResolvedIdentity, "name" | "email" | "productAccess" | "isPlatformOwner">;

function hasToolAccess(identity: ClientIdentity | null, tool: string): boolean {
  if (!identity) return false;
  return identity.isPlatformOwner || identity.productAccess.some((access) => access.productKey === tool);
}

function initialsFor(name: string | null, email: string): string {
  const source = (name ?? email).trim();
  const parts = source.split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0][0]}${parts[parts.length - 1][0]}` : source.slice(0, 2);
  return letters.toUpperCase();
}

const aWeighting = [-26.2, -16.1, -8.6, -3.2, 0, 1.2, 1, -1.1];

type View = "plan" | "model" | "assessment" | "report";

const toDb = (levels: number[]) =>
  10 * Math.log10(levels.reduce((sum, level) => sum + 10 ** (level / 10), 0));

const fixed = (value: number, digits = 1) => Number.isFinite(value) ? value.toFixed(digits) : "—";

// Single-figure dB(A) equivalent of the frequency-dependent barrier terms (computed screening
// plus manual allowance), found by comparing the source LwA with and without those terms applied -
// the only meaningful way to collapse a per-band effect into one number for display.
function barrierEffectDb(path: PathDatum, model: SourceAcousticModel) {
  const before = 10 * Math.log10(model.bands.reduce((sum, level, index) => sum + 10 ** ((level + aWeighting[index]) / 10), 0));
  const after = 10 * Math.log10(model.bands.reduce((sum, level, index) => sum + 10 ** ((level + aWeighting[index] - path.barrierScreening[index] - model.barrierAttenuation) / 10), 0));
  return before - after;
}

export default function Home() {
  const [view, setView] = useState<View>("plan");
  const [project, setProject] = useState("Riverside Energy Centre");
  const [preparedBy, setPreparedBy] = useState("");
  const [planSummary, setPlanSummary] = useState<PlanSummary>(emptyPlanSummary);
  const [assessmentNsrId, setAssessmentNsrId] = useState("");
  const [assessmentSourceId, setAssessmentSourceId] = useState("all");
  const [modelSourceId, setModelSourceId] = useState("");
  const [modelNsrId, setModelNsrId] = useState("");
  const [sourceModels, setSourceModels] = useState<Record<string, SourceAcousticModel>>({});
  const [sourceGroups, setSourceGroups] = useState<Record<string, SourceGroup>>(defaultSourceGroups);
  const [sourceGroupAssignments, setSourceGroupAssignments] = useState<Record<string, string>>({});
  const [runtime, setRuntime] = useState(60);
  const [period, setPeriod] = useState<"day" | "night">("night");
  const [backgroundDay, setBackgroundDay] = useState(45);
  const [backgroundNight, setBackgroundNight] = useState(34);
  const background = period === "day" ? backgroundDay : backgroundNight;
  const [tonality, setTonality] = useState(2);
  const [impulsivity, setImpulsivity] = useState(0);
  const [intermittency, setIntermittency] = useState(3);
  const [otherCharacter, setOtherCharacter] = useState(0);
  const [sourceUncertainty, setSourceUncertainty] = useState(1.5);
  const [modelUncertainty, setModelUncertainty] = useState(2.5);
  const [backgroundUncertainty, setBackgroundUncertainty] = useState(1.2);

  const [studyId, setStudyId] = useState<string | null>(null);
  const [studies, setStudies] = useState<StudyListItem[]>([]);
  const [studiesOpen, setStudiesOpen] = useState(false);
  const [studiesLoading, setStudiesLoading] = useState(false);
  const [studiesError, setStudiesError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [restoreRequest, setRestoreRequest] = useState<{ token: number; summary: PlanSummary } | null>(null);
  const [identity, setIdentity] = useState<ClientIdentity | null>(null);
  const signInHref = signInPath("/");

  const toolNavItems: AppShellToolNavItem[] = useMemo(() => TOOL_ORDER.map((tool) => ({
    tool,
    href: tool === "soundBarrier" ? "/" : TOOL_DOMAINS[tool],
    active: tool === "soundBarrier",
    locked: tool === "soundBarrier" ? false : !hasToolAccess(identity, tool),
  })), [identity]);

  // Sound-barrier is a Tier 1 — Linked tool (ADR-0005): it does not own a
  // project list of its own. The platform passes project context in via
  // deep-link query params on entry rather than the tool re-asking the
  // user to pick a project — PEP-004 §10, "The platform shall pass
  // project/system/asset context into integrated modules rather than
  // requiring re-selection." "Studies" below is this tool's own saved
  // scenarios, a separate concept from the platform's project.
  const [platformProject] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("projectId");
    const name = params.get("projectName");
    return id && name ? { id, name } : null;
  });

  useEffect(() => {
    fetch("/api/me")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: ClientIdentity | null) => setIdentity(data))
      .catch(() => setIdentity(null));
  }, []);

  const operationIdRef = useRef(0);
  const lastCleanSnapshotRef = useRef<string | null>(null);
  const restoreTokenRef = useRef(0);

  const preparedByName = preparedBy.trim() || "Acoustic practitioner";

  function buildSnapshot(): StudySnapshot {
    return {
      project, preparedBy, planSummary, assessmentNsrId, assessmentSourceId, modelSourceId, modelNsrId,
      sourceModels, sourceGroups, sourceGroupAssignments, runtime, period, backgroundDay, backgroundNight,
      tonality, impulsivity, intermittency, otherCharacter, sourceUncertainty, modelUncertainty, backgroundUncertainty,
    };
  }

  // Rendered image bytes (previewDataUrl, baseImageDataUrl) are re-encoded on every canvas render
  // and never stay byte-identical across a save/restore cycle even with no user edits, so they're
  // excluded here. sourceFingerprint is stable (a SHA-256 hash of the uploaded file's bytes,
  // computed once at upload time, not re-derived from re-rendered pixels) and is kept so
  // replacing a drawing is still detected as a change.
  // Restoring a drawing always reconstructs it as a flattened single-page image (a PDF's original
  // pages can't be recovered from a raster), so fileType/page/pageCount are also excluded here —
  // otherwise reopening a PDF-sourced study would show a false "unsaved" badge immediately.
  function comparableSnapshot(snapshot: StudySnapshot) {
    const stripImages = (drawing: PlanSummary["detailDrawing"]) => ({ ...drawing, previewDataUrl: "", baseImageDataUrl: "", fileType: "None" as const, page: 0, pageCount: 0 });
    return {
      ...snapshot,
      planSummary: {
        ...snapshot.planSummary,
        previewDataUrl: "",
        baseImageDataUrl: "",
        detailDrawing: stripImages(snapshot.planSummary.detailDrawing),
        siteDrawing: stripImages(snapshot.planSummary.siteDrawing),
      },
    };
  }

  function normalizeSnapshot(snapshot: StudySnapshot) {
    const legacy = snapshot as StudySnapshot & { background?: number; facade?: boolean };
    let next: StudySnapshot = snapshot;
    if (typeof legacy.background === "number" && typeof snapshot.backgroundDay !== "number" && typeof snapshot.backgroundNight !== "number") {
      next = { ...snapshot, backgroundDay: legacy.background, backgroundNight: legacy.background };
    }
    const legacyFacade = typeof legacy.facade === "boolean" ? legacy.facade : true;
    const hasMissingFacadeReflection = next.planSummary.nsrs.some((nsr) => typeof nsr.facadeReflection !== "boolean");
    if (hasMissingFacadeReflection) {
      next = {
        ...next,
        planSummary: {
          ...next.planSummary,
          nsrs: next.planSummary.nsrs.map((nsr) => typeof nsr.facadeReflection === "boolean" ? nsr : { ...nsr, facadeReflection: legacyFacade }),
        },
      };
    }
    return next;
  }

  function applySnapshot(snapshot: StudySnapshot) {
    const normalized = normalizeSnapshot(snapshot);
    setProject(normalized.project);
    setPreparedBy(normalized.preparedBy);
    setPlanSummary(normalized.planSummary);
    setAssessmentNsrId(normalized.assessmentNsrId);
    setAssessmentSourceId(normalized.assessmentSourceId);
    setModelSourceId(normalized.modelSourceId);
    setModelNsrId(normalized.modelNsrId);
    setSourceModels(normalized.sourceModels);
    setSourceGroups(normalized.sourceGroups);
    setSourceGroupAssignments(normalized.sourceGroupAssignments);
    setRuntime(normalized.runtime);
    setPeriod(normalized.period);
    setBackgroundDay(normalized.backgroundDay);
    setBackgroundNight(normalized.backgroundNight);
    setTonality(normalized.tonality);
    setImpulsivity(normalized.impulsivity);
    setIntermittency(normalized.intermittency);
    setOtherCharacter(normalized.otherCharacter);
    setSourceUncertainty(normalized.sourceUncertainty);
    setModelUncertainty(normalized.modelUncertainty);
    setBackgroundUncertainty(normalized.backgroundUncertainty);
    restoreTokenRef.current += 1;
    setRestoreRequest({ token: restoreTokenRef.current, summary: normalized.planSummary });
  }

  async function refreshStudies() {
    setStudiesLoading(true);
    setStudiesError("");
    try {
      const response = await fetch("/api/studies");
      if (response.status === 401) {
        setAuthRequired(true);
        setStudies([]);
        return;
      }
      const data = (await response.json()) as { studies?: StudyListItem[]; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not load saved studies.");
      setAuthRequired(false);
      setStudies(data.studies ?? []);
    } catch (error) {
      setStudiesError(error instanceof Error ? error.message : "Could not load saved studies.");
    } finally {
      setStudiesLoading(false);
    }
  }

  useEffect(() => { void refreshStudies(); }, []);

  // Derived, not stored: recomputed fresh every render from the live form state versus the last
  // successful save/open, so an edit made while a save is in flight is never silently marked
  // "saved" once that save resolves, and the badge can never get stuck once isSaving clears.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const currentComparable = useMemo(() => JSON.stringify(comparableSnapshot(buildSnapshot())), [project, preparedBy, planSummary, assessmentNsrId, assessmentSourceId, modelSourceId, modelNsrId, sourceModels, sourceGroups, sourceGroupAssignments, runtime, period, backgroundDay, backgroundNight, tonality, impulsivity, intermittency, otherCharacter, sourceUncertainty, modelUncertainty, backgroundUncertainty]);
  const isClean = lastCleanSnapshotRef.current !== null && currentComparable === lastCleanSnapshotRef.current;
  const saveState: "idle" | "saving" | "saved" | "error" | "signed-out" = isSaving ? "saving" : isClean ? "saved" : authRequired ? "signed-out" : saveError ? "error" : "idle";

  function supersedeInFlightSave() {
    operationIdRef.current += 1;
    setIsSaving(false);
    setSaveError(false);
    return operationIdRef.current;
  }

  async function saveStudy() {
    const requestId = supersedeInFlightSave();
    setIsSaving(true);
    const snapshot = buildSnapshot();
    try {
      const response = await fetch(studyId ? `/api/studies/${studyId}` : "/api/studies", {
        method: studyId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: project.trim() || "Untitled study", preparedBy, snapshot }),
      });
      if (response.status === 401) {
        if (requestId !== operationIdRef.current) return;
        setIsSaving(false);
        setAuthRequired(true);
        return;
      }
      const data = (await response.json()) as { study?: { id: string }; error?: string };
      if (!response.ok || !data.study) throw new Error(data.error ?? "Could not save this study.");
      if (requestId !== operationIdRef.current) return;
      setAuthRequired(false);
      setStudyId(data.study.id);
      lastCleanSnapshotRef.current = JSON.stringify(comparableSnapshot(snapshot));
      setIsSaving(false);
      void refreshStudies();
    } catch {
      if (requestId !== operationIdRef.current) return;
      setIsSaving(false);
      setSaveError(true);
    }
  }

  async function openStudy(id: string) {
    setStudiesError("");
    const requestId = supersedeInFlightSave();
    try {
      const response = await fetch(`/api/studies/${id}`);
      if (response.status === 401) {
        if (requestId !== operationIdRef.current) return;
        setAuthRequired(true);
        return;
      }
      const data = (await response.json()) as { study?: { id: string; snapshot: StudySnapshot }; error?: string };
      if (!response.ok || !data.study) throw new Error(data.error ?? "Could not open this study.");
      if (requestId !== operationIdRef.current) return;
      setAuthRequired(false);
      const normalized = normalizeSnapshot(data.study.snapshot);
      applySnapshot(normalized);
      setStudyId(data.study.id);
      lastCleanSnapshotRef.current = JSON.stringify(comparableSnapshot(normalized));
      setStudiesOpen(false);
    } catch (error) {
      if (requestId !== operationIdRef.current) return;
      setStudiesError(error instanceof Error ? error.message : "Could not open this study.");
    }
  }

  async function deleteStudy(id: string) {
    setStudiesError("");
    const requestId = supersedeInFlightSave();
    try {
      const response = await fetch(`/api/studies/${id}`, { method: "DELETE" });
      if (response.status === 401) {
        if (requestId === operationIdRef.current) setAuthRequired(true);
        return;
      }
      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        throw new Error(data.error ?? "Could not delete this study.");
      }
      if (requestId === operationIdRef.current && id === studyId) {
        setStudyId(null);
        lastCleanSnapshotRef.current = null;
      }
      void refreshStudies();
    } catch (error) {
      if (requestId === operationIdRef.current) setStudiesError(error instanceof Error ? error.message : "Could not delete this study.");
    }
  }

  function newStudy() {
    supersedeInFlightSave();
    applySnapshot(emptyStudySnapshot());
    setStudyId(null);
    lastCleanSnapshotRef.current = null;
    setStudiesOpen(false);
  }

  useEffect(() => {
    setSourceModels((current) => {
      let changed = Object.keys(current).some((id) => !planSummary.sources.some((source) => source.id === id));
      const next: Record<string, SourceAcousticModel> = {};
      planSummary.sources.forEach((source) => {
        next[source.id] = current[source.id] ?? { ...defaultSourceModel, description: source.label, bands: [...defaultSourceModel.bands] };
        if (!current[source.id]) changed = true;
      });
      return changed ? next : current;
    });
  }, [planSummary.sources]);

  useEffect(() => {
    setSourceGroupAssignments((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([sourceId, groupId]) => planSummary.sources.some((source) => source.id === sourceId) && sourceGroups[groupId]));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [planSummary.sources, sourceGroups]);

  useEffect(() => {
    if (!planSummary.sources.length) {
      setModelSourceId("");
      return;
    }
    if (!planSummary.sources.some((source) => source.id === modelSourceId)) setModelSourceId(planSummary.sources[0].id);
  }, [modelSourceId, planSummary.sources]);

  useEffect(() => {
    if (!planSummary.nsrs.length) {
      setModelNsrId("");
      return;
    }
    if (!planSummary.nsrs.some((nsr) => nsr.id === modelNsrId)) setModelNsrId(planSummary.nsrs[0].id);
  }, [modelNsrId, planSummary.nsrs]);

  const assessmentNsr = planSummary.nsrs.find((nsr) => nsr.id === assessmentNsrId) ?? planSummary.nsrs[0];
  const receptorPaths = useMemo(() => assessmentNsr
    ? planSummary.paths.filter((path) => path.nsrId === assessmentNsr.id)
    : [], [assessmentNsr, planSummary.paths]);
  const assessmentPaths = useMemo(() => assessmentSourceId === "all"
    ? receptorPaths
    : receptorPaths.filter((path) => path.sourceId === assessmentSourceId), [assessmentSourceId, receptorPaths]);
  const assessmentSource = planSummary.sources.find((source) => source.id === assessmentSourceId);
  const mappedDistance = assessmentPaths.length
    ? Math.min(...assessmentPaths.map((path) => path.horizontalDistance))
    : null;

  useEffect(() => {
    if (!planSummary.nsrs.length) {
      setAssessmentNsrId("");
      return;
    }
    if (!planSummary.nsrs.some((nsr) => nsr.id === assessmentNsrId)) setAssessmentNsrId(planSummary.nsrs[0].id);
  }, [assessmentNsrId, planSummary.nsrs]);

  useEffect(() => {
    if (assessmentSourceId !== "all" && !planSummary.sources.some((source) => source.id === assessmentSourceId)) setAssessmentSourceId("all");
  }, [assessmentSourceId, planSummary.sources]);

  const modelSource = planSummary.sources.find((source) => source.id === modelSourceId) ?? planSummary.sources[0];
  const modelNsr = planSummary.nsrs.find((nsr) => nsr.id === modelNsrId) ?? planSummary.nsrs[0];
  function sourceModelFor(sourceId: string) {
    const groupId = sourceGroupAssignments[sourceId];
    const individual = sourceModels[sourceId] ?? defaultSourceModel;
    const group = groupId ? sourceGroups[groupId] : undefined;
    return group ? { ...individual, description: group.model.description, bands: group.model.bands, directivity: group.model.directivity } : individual;
  }

  const activeSourceModel = modelSource ? sourceModelFor(modelSource.id) : defaultSourceModel;
  const activeSourceGroupId = modelSource ? sourceGroupAssignments[modelSource.id] ?? "" : "";
  const activeSourceGroup = activeSourceGroupId ? sourceGroups[activeSourceGroupId] : undefined;
  const modelSourcePaths = modelSource ? planSummary.paths.filter((path) => path.sourceId === modelSource.id) : [];
  const selectedModelPath = modelSource && modelNsr ? planSummary.paths.find((path) => path.sourceId === modelSource.id && path.nsrId === modelNsr.id) : undefined;

  function updateSourceAcoustics(id: string, patch: Partial<SourceAcousticModel>) {
    const groupId = sourceGroupAssignments[id];
    if (groupId && sourceGroups[groupId]) {
      const sharedPatch: Partial<SourceAcousticModel> = {};
      if (patch.description !== undefined) sharedPatch.description = patch.description;
      if (patch.bands !== undefined) sharedPatch.bands = patch.bands;
      if (patch.directivity !== undefined) sharedPatch.directivity = patch.directivity;
      if (Object.keys(sharedPatch).length) setSourceGroups((current) => ({ ...current, [groupId]: { ...current[groupId], model: { ...current[groupId].model, ...sharedPatch } } }));
      const individualPatch: Partial<SourceAcousticModel> = {};
      if (patch.groundAttenuation !== undefined) individualPatch.groundAttenuation = patch.groundAttenuation;
      if (patch.barrierAttenuation !== undefined) individualPatch.barrierAttenuation = patch.barrierAttenuation;
      if (Object.keys(individualPatch).length) setSourceModels((current) => ({ ...current, [id]: { ...(current[id] ?? defaultSourceModel), ...individualPatch } }));
      return;
    }
    setSourceModels((current) => ({ ...current, [id]: { ...(current[id] ?? defaultSourceModel), ...patch } }));
  }

  function createSourceGroup(sourceId: string) {
    const id = crypto.randomUUID();
    const model = { ...sourceModelFor(sourceId), bands: [...sourceModelFor(sourceId).bands] };
    setSourceGroups((current) => ({ ...current, [id]: { name: `Equipment group ${Object.keys(current).length + 1}`, model } }));
    setSourceGroupAssignments((current) => ({ ...current, [sourceId]: id }));
  }

  function assignSourceGroup(sourceId: string, groupId: string) {
    setSourceGroupAssignments((current) => {
      if (!groupId) {
        const next = { ...current };
        delete next[sourceId];
        return next;
      }
      return { ...current, [sourceId]: groupId };
    });
  }

  function predictReceiverBands(paths: typeof assessmentPaths): number[] | null {
    if (!paths.length) return null;
    return octaveBands.map((_, index) => toDb(paths.map((path) => {
        const model = sourceModelFor(path.sourceId);
        const facadeCorrection = (planSummary.nsrs.find((nsr) => nsr.id === path.nsrId)?.facadeReflection ?? true) ? 3 : 0;
        const pathDistance = Math.max(1, path.slantDistance);
        const pathDivergence = 20 * Math.log10(pathDistance) + 11;
        const directivityCorrection = 10 * Math.log10(Math.max(0.5, model.directivity));
        const barrierScreening = path.barrierScreening[index] ?? 0;
        return model.bands[index] + directivityCorrection - pathDivergence
          - atmosphericRate[index] * pathDistance - model.groundAttenuation - barrierScreening - model.barrierAttenuation + facadeCorrection;
      })));
  }

  function rateReceiverBands(receiverBands: number[] | null) {
    const referenceMinutes = bs4142ReferenceMinutes(period);
    const timeCorrection = onTimeCorrection(period, runtime);
    const characterCorrection = tonality + impulsivity + intermittency + otherCharacter;
    if (!receiverBands) {
      return {
        steadySpecific: NaN, timeCorrection, specific: NaN, characterCorrection, rating: NaN, excess: NaN,
        impact: { label: "Not mapped — map source-to-receptor geometry first", tone: "unknown", code: "—" },
        referenceMinutes,
      };
    }
    const steadySpecific = toDb(receiverBands.map((level, index) => level + aWeighting[index]));
    const specific = steadySpecific + timeCorrection;
    const rating = specific + characterCorrection;
    const excess = rating - background;
    const impact = excess >= 10
      ? { label: "Significant adverse impact indicated", tone: "critical", code: "High" }
      : excess >= 5
        ? { label: "Adverse impact indicated", tone: "warning", code: "Elevated" }
        : excess >= 0
          ? { label: "Low adverse impact indication", tone: "watch", code: "Moderate" }
          : { label: "Low impact indication", tone: "positive", code: "Low" };
    return { steadySpecific, timeCorrection, specific, characterCorrection, rating, excess, impact, referenceMinutes };
  }

  const result = (() => {
    const receiverBands = predictReceiverBands(assessmentPaths);
    const rated = rateReceiverBands(receiverBands);
    const uncertainty = Math.sqrt(sourceUncertainty ** 2 + modelUncertainty ** 2 + backgroundUncertainty ** 2);
    const sourceLwA = toDb(activeSourceModel.bands.map((level, index) => level + aWeighting[index]));
    const divergence = mappedDistance !== null ? 20 * Math.log10(Math.max(1, mappedDistance)) + 11 : NaN;
    const directivityCorrection = 10 * Math.log10(Math.max(0.5, activeSourceModel.directivity));
    const quantityGain = 10 * Math.log10(Math.max(1, assessmentPaths.length));
    return {
      ...rated, sourceLwA, receiverBands, divergence, quantityGain, directivityCorrection, uncertainty,
    };
  })();

  const receptorResults = planSummary.nsrs.map((nsr) => {
    const paths = planSummary.paths.filter((path) => path.nsrId === nsr.id);
    const receiverBands = predictReceiverBands(paths);
    const rated = rateReceiverBands(receiverBands);
    return { nsr, paths, receiverBands, steadyLevel: rated.steadySpecific, ...rated };
  });
  const selectedPathBands = predictReceiverBands(selectedModelPath ? [selectedModelPath] : []);
  const selectedPathLevel = selectedPathBands ? toDb(selectedPathBands.map((level, index) => level + aWeighting[index])) : NaN;
  const selectedPathDivergence = selectedModelPath ? 20 * Math.log10(Math.max(1, selectedModelPath.slantDistance)) + 11 : null;

  function downloadAudit() {
    const payload = {
      generated: new Date().toISOString(),
      project,
      preparedBy: preparedByName,
      methodology: ["ISO 9613-2:1996 method", "BS 4142:2014+A1:2019"],
      sourceGroups,
      sources: planSummary.sources.map((source) => ({ geometry: source, groupId: sourceGroupAssignments[source.id] ?? null, acoustics: sourceModelFor(source.id) })),
      sitePlan: planSummary,
      propagation: { selectedPaths: assessmentPaths, facadeReflection: assessmentNsr?.facadeReflection ?? true },
      assessment: { receptor: assessmentNsr?.label ?? null, sourceScope: assessmentSource?.label ?? "All mapped sources", period, runtimeMinutes: runtime, backgroundLA90Db: background, characterCorrectionDb: result.characterCorrection },
      results: { specificLAeqDb: +fixed(result.specific), ratingLArTrDb: +fixed(result.rating), excessOverBackgroundDb: +fixed(result.excess), expandedScreeningUncertaintyDb: +fixed(result.uncertainty) },
      notice: "Screening calculation record. Requires review and sign-off by a competent acoustic practitioner before regulatory use.",
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${project.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-acoustic-audit.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const sections: { id: View; number: string; label: string; meta: string }[] = [
    { id: "plan", number: "01", label: "Linked geometry", meta: "Detail model & NSRs" },
    { id: "model", number: "02", label: "Source & propagation", meta: "ISO 3744 / ISO 9613-2" },
    { id: "assessment", number: "03", label: "Rating assessment", meta: "BS 4142" },
    { id: "report", number: "04", label: "Technical report", meta: "Audit-ready draft" },
  ];

  const activeStepIndex = sections.findIndex((section) => section.id === view);

  return (
    <AppShell
      activeTool="soundBarrier"
      project={platformProject ?? { id: "none", name: "No project — opened directly" }}
      projects={platformProject ? [platformProject] : []}
      projectNavItems={[]}
      toolNavItems={toolNavItems}
      user={{ initials: identity ? initialsFor(identity.name, identity.email) : "–" }}
    >
      <ContentHead
        breadcrumb={[{ label: "Sound Barrier" }]}
        title="Sound Barrier"
        division="soundBarrier"
        meta={
          <span className="content-head-meta">
            <label>
              <span>Active study</span>
              <input aria-label="Project name" value={project} onChange={(event) => setProject(event.target.value)} />
            </label>
            <label>
              <span>Prepared by</span>
              <input aria-label="Prepared by" value={preparedBy} onChange={(event) => setPreparedBy(event.target.value)} placeholder="Acoustic practitioner" />
            </label>
            <span className="content-head-studies studies-menu">
              <button className="button ghost" onClick={() => setStudiesOpen((open) => !open)}>Studies{studies.length ? ` (${studies.length})` : ""}</button>
              {studiesOpen && <div className="studies-panel">
                <div className="studies-panel-head"><b>Saved studies</b>{!authRequired && <button className="text-button" onClick={newStudy}>+ New study</button>}</div>
                {authRequired ? (
                  <div className="signin-prompt">
                    <p className="helper">Sign in to save studies and see the ones you've already saved.</p>
                    <a className="button primary wide" href={signInHref}>Sign in</a>
                  </div>
                ) : <>
                  {studiesLoading && <p className="helper">Loading…</p>}
                  {studiesError && <p className="helper error">{studiesError}</p>}
                  {!studiesLoading && !studies.length && !studiesError && <p className="helper">No studies saved yet.</p>}
                  <ul className="studies-list">
                    {studies.map((item) => (
                      <li key={item.id} className={item.id === studyId ? "active" : ""}>
                        <button onClick={() => void openStudy(item.id)}>
                          <b>{item.name}</b>
                          <small>{item.preparedBy || "Acoustic practitioner"} · {new Date(item.updatedAt).toLocaleString()}</small>
                        </button>
                        <button className="text-button danger" onClick={() => void deleteStudy(item.id)} aria-label={`Delete ${item.name}`}>✕</button>
                      </li>
                    ))}
                  </ul>
                </>}
              </div>}
            </span>
            <span className={`saved-state ${saveState}`}><span />{saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved to database" : saveState === "signed-out" ? <a href={signInHref}>Sign in to save</a> : saveState === "error" ? "Save failed" : "Not yet saved"}</span>
          </span>
        }
        secondaryAction={{ label: "Save", onClick: () => void saveStudy() }}
        primaryAction={{ label: "Export PDF", onClick: () => { setView("report"); setTimeout(() => window.print(), 100); } }}
      />

      <StepTabs
        labels={sections.map((section) => `${section.number} · ${section.label}`)}
        activeIndex={activeStepIndex}
        division="soundBarrier"
        onChange={(index) => setView(sections[index].id)}
      />

      <div className="workspace">
        <section className="content">
          <div hidden={view !== "plan"}><PlanWorkspace onChange={setPlanSummary} onContinue={() => setView("model")} restoreRequest={restoreRequest} /></div>
          {view === "model" && (
            <>
              <div className="page-heading">
                <div><p className="eyebrow">Mapped propagation model / {planSummary.paths.length} source–NSR paths</p><h1>Define every source. Review every receptor.</h1><p>Attach acoustic data to each source from Step 1, then calculate its actual mapped path to every NSR.</p></div>
                <div className="method-chip"><span>Method</span><strong>ISO 9613-2:1996 method</strong><small>Favourable propagation conditions</small></div>
              </div>
              {!planSummary.sources.length || !planSummary.nsrs.length || !planSummary.paths.length ? <section className="card model-empty"><span>02</span><div><h2>Complete the mapped geometry first</h2><p>Step 2 needs at least one 3D source, one placed detail model and one NSR. Distances and source heights are taken directly from Step 1.</p></div><button className="button primary" onClick={() => setView("plan")}>Return to linked geometry</button></section> :
              <div className="propagation-workspace">
                <aside className="card source-register">
                  <div className="card-header"><div><p className="eyebrow">Source register</p><h2>{planSummary.sources.length} mapped sources</h2></div></div>
                  <div className="source-register-list">{planSummary.sources.map((source, index) => { const model = sourceModelFor(source.id); const group = sourceGroups[sourceGroupAssignments[source.id]]; return <button key={source.id} className={modelSource?.id === source.id ? "active" : ""} onClick={() => setModelSourceId(source.id)}><span>{String(index + 1).padStart(2, "0")}</span><div><b>{source.label}</b><small>{group ? group.name : model.description}</small><em>{source.width.toFixed(1)} × {source.depth.toFixed(1)} × {source.height.toFixed(1)} m</em></div><i>{fixed(toDb(model.bands.map((level, bandIndex) => level + aWeighting[bandIndex])), 0)} dB</i></button>; })}</div>
                  <div className="source-register-summary"><span><b>{planSummary.nsrs.length}</b> NSRs</span><span><b>{planSummary.paths.length}</b> paths</span><span><b>{planSummary.walls.length}</b> walls</span></div>
                </aside>

                <div className="propagation-main">
                  {modelSource && <section className="card source-data-card">
                    <div className="card-header"><div><p className="eyebrow">{modelSource.label} / Acoustic input</p><h2>Source sound power</h2></div><div className="source-geometry-chip"><span>Centre height</span><b>{sourceCentreHeight(modelSource).toFixed(2)} m</b></div></div>
                    <div className="equipment-group-panel">
                      <label><span>Equipment noise group</span><select value={activeSourceGroupId} onChange={(event) => assignSourceGroup(modelSource.id, event.target.value)}><option value="">Individual source data</option>{Object.entries(sourceGroups).map(([id, group]) => <option key={id} value={id}>{group.name} · {Object.values(sourceGroupAssignments).filter((groupId) => groupId === id).length} source(s)</option>)}</select></label>
                      <button className="button ghost" onClick={() => createSourceGroup(modelSource.id)}>New group from this source</button>
                      {activeSourceGroup && <label className="group-name-field"><span>Group name</span><input value={activeSourceGroup.name} onChange={(event) => setSourceGroups((current) => ({ ...current, [activeSourceGroupId]: { ...current[activeSourceGroupId], name: event.target.value } }))} /></label>}
                      <p>{activeSourceGroup ? <>Spectrum, description and directivity update <b>{Object.values(sourceGroupAssignments).filter((groupId) => groupId === activeSourceGroupId).length} assigned sources</b>. Path attenuation remains individual.</> : "Assign identical equipment to a group to enter its acoustic data once."}</p>
                    </div>
                    {activeSourceGroup?.basis && <div className="preset-basis"><span>Worst-case preset</span><p>{activeSourceGroup.basis} Values are converted to unweighted octave-band Lw so this tool’s Total A calculation reproduces the published LWA.</p>{activeSourceGroup.sourceUrl && <a href={activeSourceGroup.sourceUrl} target="_blank" rel="noreferrer">Open source assessment ↗</a>}<small>Q2 directivity and zero ground/barrier attenuation are conservative tool defaults, not values stated in the source report. Replace all assumptions with project-specific manufacturer data when known.</small></div>}
                    <label className="field-label" htmlFor="source-description">Equipment description</label>
                    <input id="source-description" className="text-field" value={activeSourceModel.description} onChange={(event) => updateSourceAcoustics(modelSource.id, { description: event.target.value })} />
                    <div className="spectrum-table"><div className="spectrum-row spectrum-head"><span>Octave band</span>{octaveBands.map((band) => <span key={band}>{band >= 1000 ? `${band / 1000}k` : band}</span>)}<span>Total A</span></div><div className="spectrum-row"><span>Lw dB</span>{activeSourceModel.bands.map((value, index) => <input key={octaveBands[index]} aria-label={`${modelSource.label}, ${octaveBands[index]} hertz sound power`} type="number" value={value} onChange={(event) => { const bands = [...activeSourceModel.bands]; bands[index] = Number(event.target.value); updateSourceAcoustics(modelSource.id, { bands }); }} />)}<strong>{fixed(toDb(activeSourceModel.bands.map((level, index) => level + aWeighting[index])))}</strong></div></div>
                    <div className="source-assumption-grid">
                      <label><span>Directivity</span><select value={activeSourceModel.directivity} onChange={(event) => updateSourceAcoustics(modelSource.id, { directivity: Number(event.target.value) })}><option value="1">Q1 · free field</option><option value="2">Q2 · ground plane</option><option value="4">Q4 · edge</option><option value="8">Q8 · corner</option></select></label>
                      <label><span>Ground attenuation, A<sub>gr</sub></span><div><input type="number" min="0" max="20" step="0.5" value={activeSourceModel.groundAttenuation} onChange={(event) => updateSourceAcoustics(modelSource.id, { groundAttenuation: Number(event.target.value) })} /><em>dB</em></div></label>
                      <label><span>Additional barrier allowance</span><div><input type="number" min="0" max="25" step="0.5" value={activeSourceModel.barrierAttenuation} onChange={(event) => updateSourceAcoustics(modelSource.id, { barrierAttenuation: Number(event.target.value) })} /><em>dB</em></div><small>Screening from mapped walls is computed automatically per path. Add extra dB here only for barriers not drawn on the plan.</small></label>
                    </div>
                  </section>}

                  <section className="card path-review-card">
                    <div className="card-header"><div><p className="eyebrow">Mapped geometry / {modelSource?.label}</p><h2>Source-to-receptor paths</h2></div><span className="equation">L<sub>p</sub> = L<sub>w</sub> + D<sub>c</sub> − A</span></div>
                    <div className="path-review-grid">
                      <div className="path-table"><div className="path-table-head"><span>NSR</span><span>Horizontal</span><span>3D path</span><span>Predicted L<sub>Aeq</sub></span></div>{[...modelSourcePaths].sort((a, b) => a.horizontalDistance - b.horizontalDistance).map((path) => { const nsr = planSummary.nsrs.find((item) => item.id === path.nsrId); const bands = predictReceiverBands([path]) ?? []; const level = toDb(bands.map((band, index) => band + aWeighting[index])); return <button key={path.nsrId} className={modelNsr?.id === path.nsrId ? "active" : ""} onClick={() => setModelNsrId(path.nsrId)}><span><b>{path.nsrLabel}</b><small>{nsr?.receptorType}</small></span><strong>{path.horizontalDistance.toFixed(1)} m</strong><strong>{path.slantDistance.toFixed(1)} m</strong><output>{fixed(level)} dB</output></button>; })}</div>
                      <div className="path-ledger"><div><small>Selected path</small><strong>{modelSource?.label} → {modelNsr?.label}</strong></div><span><small>Source acoustic centre</small><b>{modelSource ? sourceCentreHeight(modelSource).toFixed(2) : "—"} m</b></span><span><small>NSR assessment height</small><b>{modelNsr?.height.toFixed(2) ?? "—"} m</b></span><span><small>Geometric divergence</small><b>{selectedPathDivergence ? `−${fixed(selectedPathDivergence)} dB` : "—"}</b></span><span><small>Ground (manual)</small><b>−{fixed(activeSourceModel.groundAttenuation)} dB</b></span><span><small>Barrier screening{selectedModelPath?.screeningWallLabel ? ` · ${selectedModelPath.screeningWallLabel}` : " · no screening wall"}</small><b>−{selectedModelPath ? fixed(barrierEffectDb(selectedModelPath, activeSourceModel)) : "0.0"} dB</b></span><div className="path-level"><small>Predicted source contribution</small><strong>{selectedModelPath ? fixed(selectedPathLevel) : "—"}<em>dB L<sub>Aeq</sub></em></strong></div></div>
                    </div>
                  </section>

                  <section className="card receptor-results-card">
                    <div className="card-header"><div><p className="eyebrow">All sources combined</p><h2>Receptor result schedule</h2></div><span className="verified-badge">Logarithmic sum</span></div>
                    <DataTable
                      gridTemplateColumns="1fr 1.1fr .55fr .8fr .9fr 70px"
                      columns={[
                        { key: "nsr", label: "NSR" },
                        { key: "type", label: "Type / height" },
                        { key: "sources", label: "Sources", align: "right" },
                        { key: "path", label: "Nearest path", align: "right" },
                        { key: "level", label: "Combined LAeq", align: "right" },
                        { key: "action", label: "" },
                      ]}
                      rows={receptorResults.map(({ nsr, paths, steadyLevel }) => ({
                        id: nsr.id,
                        cells: {
                          nsr: <b>{nsr.label}</b>,
                          type: <>{nsr.receptorType}<br /><small>{nsr.height.toFixed(1)} m</small></>,
                          sources: paths.length,
                          path: paths.length ? `${Math.min(...paths.map((path) => path.horizontalDistance)).toFixed(1)} m` : "—",
                          level: `${fixed(steadyLevel)} dB`,
                          action: <button onClick={() => { setAssessmentNsrId(nsr.id); setAssessmentSourceId("all"); setView("assessment"); }}>Assess →</button>,
                        },
                      }))}
                    />
                  </section>

                  <div className="bottom-action"><button className="button ghost" onClick={() => setView("plan")}>← Back to geometry</button><button className="button primary" onClick={() => { if (modelNsr) setAssessmentNsrId(modelNsr.id); setAssessmentSourceId("all"); setView("assessment"); }}>Continue to BS 4142 →</button></div>
                </div>
              </div>}
            </>
          )}

          {view === "assessment" && (
            <>
              <div className="page-heading">
                <div><p className="eyebrow">Rating assessment / {assessmentNsr?.label ?? "No receptor selected"}</p><h1>Test the mapped sound in context.</h1><p>Choose an NSR and assess all mapped sources together, or isolate one source contribution for review.</p></div>
                <div className="method-chip"><span>Method</span><strong>BS 4142:2014+A1:2019</strong><small>Initial indication before context</small></div>
              </div>
              <section className="card assessment-scope">
                <div className="card-header"><div><p className="eyebrow">Mapped assessment scope</p><h2>Noise sources and NSRs</h2></div><span className="verified-badge">{planSummary.paths.length} mapped paths</span></div>
                <div className="assessment-scope-grid">
                  <label><span>Noise-sensitive receptor</span><select value={assessmentNsr?.id ?? ""} disabled={!planSummary.nsrs.length} onChange={(event) => setAssessmentNsrId(event.target.value)}>{!planSummary.nsrs.length && <option value="">Add an NSR in Step 1</option>}{planSummary.nsrs.map((nsr) => <option key={nsr.id} value={nsr.id}>{nsr.label} · {nsr.receptorType} · {nsr.height.toFixed(1)} m</option>)}</select></label>
                  <label><span>Source contribution</span><select value={assessmentSourceId} disabled={!planSummary.sources.length} onChange={(event) => setAssessmentSourceId(event.target.value)}><option value="all">All mapped sources combined</option>{planSummary.sources.map((source) => <option key={source.id} value={source.id}>{source.label} · centre {sourceCentreHeight(source).toFixed(1)} m</option>)}</select></label>
                  <div className="scope-stat"><small>Included sources</small><strong>{assessmentPaths.length}</strong><span>{assessmentSourceId === "all" ? "Combined logarithmically" : "Individual contribution"}</span></div>
                  <div className="scope-stat"><small>Nearest selected path</small><strong>{mappedDistance ? `${mappedDistance.toFixed(1)} m` : "—"}</strong><span>{assessmentNsr ? `${assessmentNsr.label} at ${assessmentNsr.height.toFixed(1)} m` : "Complete linked geometry"}</span></div>
                </div>
                {receptorPaths.length > 0 && <div className="assessment-paths" aria-label="Mapped source paths for selected receptor"><span>Inspect contribution</span><button className={assessmentSourceId === "all" ? "active" : ""} onClick={() => setAssessmentSourceId("all")}><b>All sources</b><small>{receptorPaths.length} paths</small></button>{[...receptorPaths].sort((a, b) => a.horizontalDistance - b.horizontalDistance).map((path) => <button key={path.sourceId} className={assessmentSourceId === path.sourceId ? "active" : ""} onClick={() => setAssessmentSourceId(path.sourceId)}><b>{path.sourceLabel}</b><small>{path.horizontalDistance.toFixed(1)} m horizontal · {path.slantDistance.toFixed(1)} m 3D</small></button>)}</div>}
              </section>
              <div className="assessment-grid">
                <section className="card assessment-inputs">
                  <div className="card-header"><div><p className="eyebrow">Temporal correction</p><h2>Assessment period</h2></div></div>
                  <div className="segment-control" role="group" aria-label="Assessment period"><button className={period === "day" ? "active" : ""} onClick={() => setPeriod("day")}>Day · 07:00–23:00</button><button className={period === "night" ? "active" : ""} onClick={() => setPeriod("night")}>Night · 23:00–07:00</button></div>
                  <label className="range-field"><span><b>Equipment on-time</b><output>{Math.min(runtime, period === "day" ? 60 : 15)} of {period === "day" ? 60 : 15} min</output></span><input type="range" min="1" max={period === "day" ? 60 : 15} step="1" value={Math.min(runtime, period === "day" ? 60 : 15)} onChange={(event) => setRuntime(Number(event.target.value))} /></label>
                  <label className="range-field"><span><b>Representative background, L<sub>A90,T</sub></b><output>{background} dB</output></span><input type="range" min="20" max="60" value={background} onChange={(event) => (period === "day" ? setBackgroundDay(Number(event.target.value)) : setBackgroundNight(Number(event.target.value)))} /><small className="helper">Day: {fixed(backgroundDay, 0)} dB · Night: {fixed(backgroundNight, 0)} dB</small></label>
                  <div className="calculation-strip"><span>Steady at {assessmentNsr?.label ?? "receptor"} <b>{fixed(result.steadySpecific)} dB</b></span><span>On-time correction <b>{fixed(result.timeCorrection)} dB</b></span><span>Specific level <b>{fixed(result.specific)} dB</b></span></div>
                </section>

                <section className="card corrections-card">
                  <div className="card-header"><div><p className="eyebrow">Acoustic character</p><h2>Rating corrections</h2></div><strong className="correction-total">+{result.characterCorrection} dB</strong></div>
                  <Correction label="Tonality" value={tonality} values={[0, 2, 4, 6]} onChange={setTonality} note="Subjective method" guidance="2 dB where tonality is just perceptible at the assessment position; 4 dB where clearly perceptible; 6 dB where highly perceptible." />
                  <Correction label="Impulsivity" value={impulsivity} values={[0, 3, 6, 9]} onChange={setImpulsivity} note="Perceptibility at receptor" guidance="3 dB where impulsivity is just perceptible at the assessment position; 6 dB where clearly perceptible; 9 dB where highly perceptible." />
                  <Correction label="Intermittency" value={intermittency} values={[0, 3]} onChange={setIntermittency} note="Identifiable on/off character" guidance="+3 dB where the specific sound has identifiable on/off conditions and is readily distinctive against the residual acoustic environment due to its intermittency." />
                  <Correction label="Other character" value={otherCharacter} values={[0, 3]} onChange={setOtherCharacter} note="Readily distinctive" guidance="+3 dB for any other characteristic (e.g. irregular or unusual) that is readily distinctive against the residual acoustic environment and not already captured by tonality, impulsivity or intermittency." />
                  <p className="helper">Corrections must be justified by audibility at the receptor, not solely by source data.</p>
                </section>

                <section className="impact-panel">
                  <div className="impact-top"><div><p className="eyebrow">Initial BS 4142 indication</p><h2>{result.impact.label}</h2><p>Rating level is <b>{fixed(result.excess)} dB</b> relative to the representative background sound level.</p></div><div className={`impact-orb ${result.impact.tone}`}><strong>{result.excess > 0 ? "+" : ""}{fixed(result.excess, 0)}</strong><span>dB</span></div></div>
                  <div className="level-scale"><span style={{ left: `${Math.min(95, Math.max(5, ((result.excess + 10) / 30) * 100))}%` }}><i />Your result</span><div className="scale-low" /><div className="scale-watch" /><div className="scale-warn" /><div className="scale-high" /></div>
                  <div className="scale-labels"><span>−10<br /><small>Below background</small></span><span>0<br /><small>Equal</small></span><span>+5<br /><small>Adverse indication</small></span><span>+10<br /><small>Significant adverse</small></span><span>+20</span></div>
                  <div className="context-warning"><span>!</span><p><b>Context remains decisive.</b> The standard’s numerical comparison is an initial indication. Absolute levels, residual sound, receptor sensitivity, frequency content, time of day and cumulative change can modify the assessment.</p></div>
                </section>

                <section className="card uncertainty-card">
                  <div className="card-header"><div><p className="eyebrow">Traceable assumptions</p><h2>Uncertainty budget</h2></div><strong>±{fixed(result.uncertainty)} dB</strong></div>
                  <Uncertainty label="Source data" value={sourceUncertainty} onChange={setSourceUncertainty} />
                  <Uncertainty label="Propagation model" value={modelUncertainty} onChange={setModelUncertainty} />
                  <Uncertainty label="Background survey" value={backgroundUncertainty} onChange={setBackgroundUncertainty} />
                  <p className="helper">Root-sum-square screening estimate. A project-specific budget and confidence statement should be supplied by the assessor.</p>
                </section>
              </div>
              {receptorResults.length > 0 && <section className="card receptor-results-card">
                <div className="card-header"><div><p className="eyebrow">All mapped receptors / current period &amp; corrections</p><h2>Combined NSR schedule</h2></div><span className="verified-badge">BS 4142:2014+A1:2019</span></div>
                <DataTable
                  gridTemplateColumns="1fr 1.1fr .8fr .85fr .75fr 90px"
                  columns={[
                    { key: "nsr", label: "NSR" },
                    { key: "type", label: "Type / height" },
                    { key: "rating", label: "Rating level", align: "right" },
                    { key: "excess", label: "Vs. background", align: "right" },
                    { key: "indication", label: "Indication" },
                    { key: "action", label: "" },
                  ]}
                  division="soundBarrier"
                  rows={receptorResults.map(({ nsr, rating, excess, impact }) => ({
                    id: nsr.id,
                    selected: assessmentNsr?.id === nsr.id,
                    cells: {
                      nsr: <b>{nsr.label}</b>,
                      type: <>{nsr.receptorType}<br /><small>{nsr.height.toFixed(1)} m</small></>,
                      rating: `${fixed(rating)} dB`,
                      excess: `${excess > 0 ? "+" : ""}${fixed(excess)} dB`,
                      indication: <span className={`impact ${impact.tone}`}>{impact.code}</span>,
                      action: <button onClick={() => { setAssessmentNsrId(nsr.id); setAssessmentSourceId("all"); }}>{assessmentNsr?.id === nsr.id ? "Selected" : "Select →"}</button>,
                    },
                  }))}
                />
                <p className="helper">Every NSR is rated using the same assessment period, on-time and character corrections currently set above. Select a row to review its detailed calculation.</p>
              </section>}
              <div className="bottom-action"><button className="button ghost" onClick={() => setView("model")}>← Back to model</button><button className="button primary" onClick={() => setView("report")}>Build technical report →</button></div>
            </>
          )}

          {view === "report" && (
            <>
              <div className="page-heading report-heading">
                <div><p className="eyebrow">Generated technical note / Draft</p><h1>A report with its workings intact.</h1><p>Review the calculation record below, then print to PDF or download the machine-readable audit file.</p></div>
                <div className="report-actions"><button className="button ghost" onClick={downloadAudit}>Download audit data</button><button className="button primary" onClick={() => window.print()}>Print / save PDF</button></div>
              </div>
              <article className="report-paper">
                <header className="report-cover">
                  <div className="report-brand"><span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span> SOUND BARRIER — ENGCORE</div>
                  <span className="draft-stamp">DRAFT FOR REVIEW</span>
                  <p>Environmental Sound Assessment</p><h2>{project || "Untitled project"}</h2>
                  <div className="report-meta"><span><small>Reference</small>AF-2026-001</span><span><small>Revision</small>01</span><span><small>Date</small>{new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" })}</span><span><small>Prepared by</small>{preparedByName}</span></div>
                </header>
                <section className="report-section"><span className="section-no">01</span><div><h3>Executive summary</h3><p>A model was prepared to predict <b>{assessmentPaths.length} mapped source contribution{assessmentPaths.length === 1 ? "" : "s"}</b> at <b>{assessmentNsr?.label ?? "the selected receptor"}</b>{assessmentNsr ? ` (${assessmentNsr.receptorType}, ${assessmentNsr.height.toFixed(1)} m assessment height)` : ""}. Under the stated favourable propagation assumptions, the specific sound level is <b>{fixed(result.specific)} dB L<sub>Aeq,T</sub></b> and the rating level is <b>{fixed(result.rating)} dB L<sub>Ar,Tr</sub></b>.</p><div className={`report-finding ${result.impact.tone}`}><span>{result.excess > 0 ? "+" : ""}{fixed(result.excess, 0)} dB</span><p><b>{result.impact.label}.</b> This comparison is subject to the acoustic context and an indicative combined uncertainty of ±{fixed(result.uncertainty)} dB.</p></div></div></section>
                <section className="report-section"><span className="section-no">02</span><div><h3>Standards and method</h3><p>The calculation workflow references the following current UK adoptions and regulatory guidance. The licensed standards remain authoritative and must be consulted by the assessor.</p><div className="standards-table">
                  <a href="https://knowledge.bsigroup.com/products/methods-for-rating-and-assessing-industrial-and-commercial-sound" target="_blank" rel="noreferrer"><span>BS 4142:2014+A1:2019</span><b>Rating and assessment</b><em>Current</em></a>
                  <a href="https://knowledge.bsigroup.com/products/acoustics-attenuation-of-sound-during-propagation-outdoors-engineering-method-for-the-prediction-of-sound-pressure-levels-outdoors" target="_blank" rel="noreferrer"><span>BS ISO 9613-2:2024</span><b>Outdoor propagation</b><em>Current · under review</em></a>
                  <a href="https://knowledge.bsigroup.com/products/acoustics-determination-of-sound-power-levels-of-noise-sources-using-sound-pressure-engineering-methods-for-an-essentially-free-field-over-a-reflecting-plane-2/tracked-changes" target="_blank" rel="noreferrer"><span>BS EN ISO 3744:2026</span><b>Sound power determination</b><em>Current</em></a>
                  <a href="https://knowledge.bsigroup.com/products/acoustics-declaration-and-verification-of-noise-emission-values-of-machinery-and-equipment" target="_blank" rel="noreferrer"><span>BS EN ISO 4871:2009</span><b>Noise emission declaration</b><em>Current</em></a>
                  <a href="https://knowledge.bsigroup.com/products/road-traffic-noise-reducing-devices-test-method-for-determining-the-acoustic-performance-intrinsic-characteristics-sound-absorption-under-diffuse-sound-field-conditions" target="_blank" rel="noreferrer"><span>BS EN 1793-1:2025</span><b>Barrier absorption test data</b><em>Current</em></a>
                </div></div></section>
                <section className="report-section"><span className="section-no">03</span><div><h3>Linked drawings and 3D geometry</h3><div className="report-data-grid"><ReportDatum label="Detail drawing" value={planSummary.detailDrawing.fileName} /><ReportDatum label="Detail scale" value={planSummary.detailDrawing.calibrated ? "Two-point calibrated" : "Not calibrated"} /><ReportDatum label="3D noise sources" value={`${planSummary.sources.length}`} /><ReportDatum label="Receptor drawing" value={planSummary.siteDrawing.fileName} /><ReportDatum label="Receptor scale" value={planSummary.siteDrawing.calibrated ? "Two-point calibrated" : "Not calibrated"} /><ReportDatum label="Mapped paths" value={`${planSummary.paths.length}`} /></div>{(planSummary.detailDrawing.previewDataUrl || planSummary.siteDrawing.previewDataUrl) && <div className="report-drawing-gallery">{planSummary.detailDrawing.previewDataUrl && <figure className="report-drawing-preview"><img src={planSummary.detailDrawing.previewDataUrl} alt={`${planSummary.detailDrawing.fileName} detail drawing`} /><figcaption>Detail drawing · {planSummary.detailDrawing.fileName}</figcaption></figure>}{planSummary.siteDrawing.previewDataUrl && <figure className="report-drawing-preview"><img src={planSummary.siteDrawing.previewDataUrl} alt={`${planSummary.siteDrawing.fileName} receptor drawing`} /><figcaption>Receptor drawing · {planSummary.siteDrawing.fileName}</figcaption></figure>}</div>}{planSummary.sources.length > 0 && <><h4>Three-dimensional noise sources</h4><table><thead><tr><th>Reference</th><th>Footprint W × D</th><th>Base level</th><th>Block height</th><th>Acoustic centre</th></tr></thead><tbody>{planSummary.sources.map((source) => <tr key={source.id}><td>{source.label}</td><td>{fixed(source.width)} × {fixed(source.depth)} m</td><td>{fixed(source.baseLevel)} m</td><td>{fixed(source.height)} m</td><td>{fixed(sourceCentreHeight(source))}{source.centreHeightOverride !== null ? " m (override)" : " m"}</td></tr>)}</tbody></table></>}{planSummary.nsrs.length > 0 && <><h4>Noise-sensitive receptors</h4><table><thead><tr><th>Reference</th><th>Type</th><th>Assessment height</th><th>Façade</th></tr></thead><tbody>{planSummary.nsrs.map((nsr) => <tr key={nsr.id}><td>{nsr.label}</td><td>{nsr.receptorType}</td><td>{fixed(nsr.height)} m</td><td>{nsr.facadeReflection ? "+3 dB" : "Free-field"}</td></tr>)}</tbody></table></>}{planSummary.walls.length > 0 && <><h4>Acoustic walls</h4><table><thead><tr><th>Reference</th><th>Construction</th><th>Base</th><th>Height</th><th>Top level</th><th>Face</th><th>DLα / DLR</th></tr></thead><tbody>{planSummary.walls.map((wall) => <tr key={wall.id}><td>{wall.label}</td><td>{wall.construction}</td><td>{fixed(wall.baseLevel)} m</td><td>{fixed(wall.height)} m</td><td>{fixed(wall.baseLevel + wall.height)} m</td><td>{wall.surface}</td><td>{wall.absorptionIndex} / {wall.insulationIndex} dB</td></tr>)}</tbody></table></>}{planSummary.paths.length > 0 && <><h4>Mapped source-to-receptor paths</h4><table><thead><tr><th>Source</th><th>NSR</th><th>Horizontal distance</th><th>3D slant distance</th><th>Barrier screening</th><th>Screened by</th></tr></thead><tbody>{planSummary.paths.map((path) => <tr key={`${path.sourceId}-${path.nsrId}`}><td>{path.sourceLabel}</td><td>{path.nsrLabel}</td><td>{fixed(path.horizontalDistance)} m</td><td>{fixed(path.slantDistance)} m</td><td>{fixed(barrierEffectDb(path, sourceModelFor(path.sourceId)))} dB</td><td>{path.screeningWallLabel ?? "—"}</td></tr>)}</tbody></table></>}</div></section>
                <section className="report-section"><span className="section-no">04</span><div><h3>Source and propagation data</h3><div className="report-data-grid"><ReportDatum label="Modelled sources" value={`${planSummary.sources.length}`} /><ReportDatum label="Equipment groups" value={`${Object.keys(sourceGroups).length}`} /><ReportDatum label="Included paths" value={`${assessmentPaths.length}`} /><ReportDatum label="Assessed NSR" value={assessmentNsr?.label ?? "Not mapped"} /><ReportDatum label="Nearest path" value={mappedDistance ? `${mappedDistance.toFixed(1)} m` : "Not mapped"} /></div><h4>Per-source acoustic assumptions</h4><table><thead><tr><th>Source</th><th>Group / description</th><th>LwA</th><th>Directivity</th><th>Agr (manual)</th><th>Manual barrier allowance</th></tr></thead><tbody>{planSummary.sources.map((source) => { const model = sourceModelFor(source.id); const group = sourceGroups[sourceGroupAssignments[source.id]]; return <tr key={source.id}><td>{source.label}</td><td>{group?.name ?? model.description}</td><td>{fixed(toDb(model.bands.map((level, index) => level + aWeighting[index])))} dB</td><td>Q{model.directivity}</td><td>{fixed(model.groundAttenuation)} dB</td><td>{fixed(model.barrierAttenuation)} dB</td></tr>; })}</tbody></table><p className="helper">Per-path barrier screening from mapped walls is geometry-dependent and shown in the mapped source-to-receptor paths table above, not here.</p><h4>Combined predicted spectrum at {assessmentNsr?.label ?? "selected NSR"}</h4><table><thead><tr><th>Octave band, Hz</th>{octaveBands.map((band) => <th key={band}>{band}</th>)}</tr></thead><tbody><tr><td>Predicted receptor Lp, dB</td>{(result.receiverBands ?? octaveBands.map(() => NaN)).map((band, index) => <td key={octaveBands[index]}>{fixed(band)}</td>)}</tr></tbody></table></div></section>
                <section className="report-section"><span className="section-no">05</span><div><h3>Combined NSR schedule</h3><p>Rating level and BS 4142 indication for every mapped noise-sensitive receptor, calculated using the assessment period, on-time and character corrections set for this report.</p><table><thead><tr><th>NSR</th><th>Type</th><th>Assessment height</th><th>Façade</th><th>Rating level, dB</th><th>Vs. background, dB</th><th>Indication</th></tr></thead><tbody>{receptorResults.map(({ nsr, rating, excess, impact }) => <tr key={nsr.id}><td>{nsr.label}</td><td>{nsr.receptorType}</td><td>{fixed(nsr.height)} m</td><td>{nsr.facadeReflection ? "+3 dB" : "Free-field"}</td><td>{fixed(rating)}</td><td>{excess > 0 ? "+" : ""}{fixed(excess)}</td><td>{impact.code}</td></tr>)}</tbody></table></div></section>
                <section className="report-section"><span className="section-no">06</span><div><h3>BS 4142 calculation record</h3><div className="calculation-record"><span>Specific sound level <b>{fixed(result.specific)} dB</b></span><span>Character correction <b>+{result.characterCorrection} dB</b></span><span>Rating level <b>{fixed(result.rating)} dB</b></span><span>Background sound level <b>{fixed(background)} dB</b></span><span className="total">Rating minus background <b>{result.excess > 0 ? "+" : ""}{fixed(result.excess)} dB</b></span></div><h4>Professional review items</h4><ul className="review-list"><li><span>□</span> Confirm source data, operating condition and applicable equipment noise test code.</li><li><span>□</span> Validate imported drawing scale, receptor coordinates and assessment heights.</li><li><span>□</span> Check barrier geometry and declared absorption/insulation data against supplier evidence.</li><li><span>□</span> Validate terrain, screening, reflection, ground and meteorological assumptions.</li><li><span>□</span> Establish a representative background level from a documented survey.</li><li><span>□</span> Justify character corrections and evaluate the full acoustic context.</li><li><span>□</span> Complete project-specific uncertainty and mitigation sensitivity analyses.</li></ul></div></section>
                <footer className="report-footer"><p><b>Important:</b> This document is a calculation-assisted draft, not a certificate of conformity. It must be checked and signed by a competent acoustic practitioner before planning, permitting, procurement or legal reliance.</p><span>AF-2026-001 · Rev 01</span></footer>
              </article>
            </>
          )}
        </section>
      </div>
    </AppShell>
  );
}

function Correction({ label, value, values, onChange, note, guidance }: { label: string; value: number; values: number[]; onChange: (value: number) => void; note: string; guidance: string }) {
  return <div className="correction-row"><div className="correction-row-top"><div><b>{label}</b><small>{note}</small></div><div className="correction-options">{values.map((option) => <button key={option} className={value === option ? "active" : ""} onClick={() => onChange(option)}>{option === 0 ? "None" : `+${option}`}</button>)}</div></div><p className="correction-guidance">{guidance}</p></div>;
}

function Uncertainty({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return <label className="uncertainty-row"><span>{label}</span><input type="range" min="0" max="5" step="0.1" value={value} onChange={(event) => onChange(Number(event.target.value))} /><output>±{fixed(value)} dB</output></label>;
}

function ReportDatum({ label, value }: { label: string; value: string }) {
  return <span><small>{label}</small><b>{value}</b></span>;
}
