"use client";

import { useEffect, useMemo, useState } from "react";
import { emptyPlanSummary, PlanWorkspace, type PlanSummary } from "./PlanWorkspace";

const octaveBands = [63, 125, 250, 500, 1000, 2000, 4000, 8000] as const;
const aWeighting = [-26.2, -16.1, -8.6, -3.2, 0, 1.2, 1, -1.1];
const atmosphericRate = [0.0001, 0.0003, 0.0006, 0.0012, 0.0025, 0.006, 0.018, 0.06];

type View = "plan" | "model" | "assessment" | "report";

const toDb = (levels: number[]) =>
  10 * Math.log10(levels.reduce((sum, level) => sum + 10 ** (level / 10), 0));

const fixed = (value: number, digits = 1) => Number.isFinite(value) ? value.toFixed(digits) : "—";

export default function Home() {
  const [view, setView] = useState<View>("plan");
  const [project, setProject] = useState("Riverside Energy Centre");
  const [planSummary, setPlanSummary] = useState<PlanSummary>(emptyPlanSummary);
  const [assessmentNsrId, setAssessmentNsrId] = useState("");
  const [assessmentSourceId, setAssessmentSourceId] = useState("all");
  const [sourceName, setSourceName] = useState("Packaged air-cooled chiller");
  const [bands, setBands] = useState<number[]>([91, 94, 96, 95, 92, 88, 84, 79]);
  const [quantity, setQuantity] = useState(3);
  const [distance, setDistance] = useState(42);
  const [directivity, setDirectivity] = useState(2);
  const [ground, setGround] = useState(2.5);
  const [barrier, setBarrier] = useState(5);
  const [facade, setFacade] = useState(true);
  const [runtime, setRuntime] = useState(60);
  const [period, setPeriod] = useState<"day" | "night">("night");
  const [background, setBackground] = useState(34);
  const [tonality, setTonality] = useState(2);
  const [impulsivity, setImpulsivity] = useState(0);
  const [intermittency, setIntermittency] = useState(3);
  const [otherCharacter, setOtherCharacter] = useState(0);
  const [sourceUncertainty, setSourceUncertainty] = useState(1.5);
  const [modelUncertainty, setModelUncertainty] = useState(2.5);
  const [backgroundUncertainty, setBackgroundUncertainty] = useState(1.2);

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

  useEffect(() => {
    if (mappedDistance) setDistance(Math.max(1, Math.round(mappedDistance)));
  }, [mappedDistance]);

  useEffect(() => {
    if (planSummary.sources.length) setQuantity(planSummary.sources.length);
  }, [planSummary.sources.length]);

  const result = useMemo(() => {
    const quantityGain = 10 * Math.log10(Math.max(1, quantity));
    const directivityCorrection = 10 * Math.log10(Math.max(0.5, directivity));
    const divergence = 20 * Math.log10(Math.max(1, distance)) + 11;
    const facadeCorrection = facade ? 3 : 0;
    const receiverBands = bands.map((level, index) => {
      if (!assessmentPaths.length) return level + quantityGain + directivityCorrection - divergence
        - atmosphericRate[index] * distance - ground - barrier + facadeCorrection;
      return toDb(assessmentPaths.map((path) => {
        const pathDistance = Math.max(1, path.slantDistance);
        const pathDivergence = 20 * Math.log10(pathDistance) + 11;
        return level + directivityCorrection - pathDivergence
          - atmosphericRate[index] * pathDistance - ground - barrier + facadeCorrection;
      }));
    });
    const steadySpecific = toDb(receiverBands.map((level, index) => level + aWeighting[index]));
    const referenceMinutes = period === "day" ? 960 : 900;
    const timeCorrection = 10 * Math.log10(Math.min(runtime, referenceMinutes) / referenceMinutes);
    const specific = steadySpecific + timeCorrection;
    const characterCorrection = tonality + impulsivity + intermittency + otherCharacter;
    const rating = specific + characterCorrection;
    const excess = rating - background;
    const uncertainty = Math.sqrt(sourceUncertainty ** 2 + modelUncertainty ** 2 + backgroundUncertainty ** 2);
    const sourceLwA = toDb(bands.map((level, index) => level + aWeighting[index]));
    const impact = excess >= 10
      ? { label: "Significant adverse impact indicated", tone: "critical", code: "High" }
      : excess >= 5
        ? { label: "Adverse impact indicated", tone: "warning", code: "Elevated" }
        : excess >= 0
          ? { label: "Low adverse impact indication", tone: "watch", code: "Moderate" }
          : { label: "Low impact indication", tone: "positive", code: "Low" };
    return {
      sourceLwA, receiverBands, divergence, quantityGain, directivityCorrection,
      steadySpecific, timeCorrection, specific, characterCorrection, rating,
      excess, uncertainty, impact, referenceMinutes,
    };
  }, [bands, quantity, distance, directivity, ground, barrier, facade, runtime, period, assessmentPaths,
    background, tonality, impulsivity, intermittency, otherCharacter,
    sourceUncertainty, modelUncertainty, backgroundUncertainty]);

  function downloadAudit() {
    const payload = {
      generated: new Date().toISOString(),
      project,
      methodology: ["BS ISO 9613-2:2024", "BS 4142:2014+A1:2019"],
      source: { name: sourceName, octaveBandsHz: octaveBands, soundPowerLevelsDb: bands, quantity },
      sitePlan: planSummary,
      propagation: { distanceM: distance, selectedPaths: assessmentPaths, directivityQ: directivity, groundAttenuationDb: ground, barrierAttenuationDb: barrier, facadeReflection: facade },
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

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => setView("plan")} aria-label="Go to site geometry">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
          <span>ACOUSTIC<span>FIELD</span></span>
        </button>
        <div className="project-switcher">
          <span className="eyebrow">Active study</span>
          <input aria-label="Project name" value={project} onChange={(event) => setProject(event.target.value)} />
        </div>
        <div className="top-actions">
          <span className="saved-state"><span /> Model saved locally</span>
          <button className="button ghost" onClick={() => setView("report")}>Review report</button>
          <button className="button primary" onClick={() => { setView("report"); setTimeout(() => window.print(), 100); }}>Export PDF</button>
        </div>
      </header>

      <div className="workflow-header">
        <div className="workflow-title"><span>Assessment workflow</span><small>Geometry → model → assessment → report</small></div>
        <nav aria-label="Assessment sections">
          {sections.map((section) => (
            <button key={section.id} className={`rail-item ${view === section.id ? "active" : ""}`} onClick={() => setView(section.id)}>
              <span className="rail-number">{section.number}</span>
              <span><strong>{section.label}</strong><small>{section.meta}</small></span>
            </button>
          ))}
        </nav>
        <div className="standards-note">
          <span className="note-icon">§</span>
          <div><strong>Standards register</strong><p>6 editions indexed</p></div>
        </div>
      </div>

      <div className="workspace">
        <section className="content">
          <div hidden={view !== "plan"}><PlanWorkspace onChange={setPlanSummary} onContinue={() => setView("model")} /></div>
          {view === "model" && (
            <>
              <div className="page-heading">
                <div><p className="eyebrow">Environmental sound model / Rev 01</p><h1>From source power to receptor level.</h1><p>Build an octave-band propagation model with every assumption visible, editable and ready for review.</p></div>
                <div className="method-chip"><span>Method</span><strong>BS ISO 9613-2:2024</strong><small>Favourable propagation conditions</small></div>
              </div>

              <div className="model-grid">
                <section className="card source-card">
                  <div className="card-header"><div><p className="eyebrow">{planSummary.sources.length ? `${planSummary.sources.length} mapped equipment source${planSummary.sources.length === 1 ? "" : "s"}` : "Equipment source input"}</p><h2>Sound power spectrum</h2></div><span className="verified-badge">Input data</span></div>
                  <label className="field-label" htmlFor="source-name">Equipment description</label>
                  <input id="source-name" className="text-field" value={sourceName} onChange={(event) => setSourceName(event.target.value)} />
                  <div className="spectrum-table">
                    <div className="spectrum-row spectrum-head"><span>Octave band</span>{octaveBands.map((band) => <span key={band}>{band >= 1000 ? `${band / 1000}k` : band}</span>)}<span>Total A</span></div>
                    <div className="spectrum-row"><span>Lw dB</span>{bands.map((value, index) => <input key={octaveBands[index]} aria-label={`${octaveBands[index]} hertz sound power`} type="number" value={value} onChange={(event) => { const next = [...bands]; next[index] = Number(event.target.value); setBands(next); }} />)}<strong>{fixed(result.sourceLwA)}</strong></div>
                  </div>
                  <div className="inline-fields">
                    <label><span>Identical units</span><input type="number" min="1" max="50" value={quantity} onChange={(event) => setQuantity(Number(event.target.value))} /></label>
                    <label><span>Directivity Q</span><select value={directivity} onChange={(event) => setDirectivity(Number(event.target.value))}><option value="1">1 · free field</option><option value="2">2 · ground plane</option><option value="4">4 · edge</option><option value="8">8 · corner</option></select></label>
                    <div className="mini-result"><span>Combined LwA</span><strong>{fixed(result.sourceLwA + result.quantityGain)} <small>dB</small></strong></div>
                  </div>
                </section>

                <section className="card map-card">
                  <div className="card-header"><div><p className="eyebrow">Linked plan geometry</p><h2>Source–receptor geometry</h2></div><span className="scale">{planSummary.paths.length ? `${planSummary.paths.length} paths` : "Not mapped"}</span></div>
                  <div className="site-plan" aria-label="Illustrative plan showing equipment and nearest dwelling">
                    <div className="grid-lines" />
                    <div className="plant-block"><span>PLANT<br />ENCLOSURE</span></div>
                    <div className="source-point"><b>{assessmentSource?.label ?? (planSummary.sources.length ? `${planSummary.sources.length} sources` : "S-01")}</b><span>{quantity} × equipment</span></div>
                    <div className="propagation-line"><span>{distance} m</span></div>
                    <div className="barrier-line"><span>{barrier} dB barrier</span></div>
                    <div className="receptor-building"><i /><i /><span>{assessmentNsr?.label ?? "NSR-01"}</span><small>{assessmentNsr?.receptorType ?? "Nearest receptor"}</small></div>
                    <div className="contour c1" /><div className="contour c2" /><div className="contour c3" />
                  </div>
                  <div className="legend"><span><i className="source-dot" /> {planSummary.sources.length || quantity} source{(planSummary.sources.length || quantity) === 1 ? "" : "s"}</span><span><i className="receiver-dot" /> {planSummary.nsrs.length || 1} receptor{planSummary.nsrs.length === 1 ? "" : "s"}</span><span><i className="barrier-key" /> {planSummary.walls.length} barrier{planSummary.walls.length === 1 ? "" : "s"}</span><small>{mappedDistance ? `Nearest mapped horizontal path ${mappedDistance.toFixed(1)} m` : "Complete linked geometry to derive distance"}</small></div>
                </section>

                <section className="card propagation-card">
                  <div className="card-header"><div><p className="eyebrow">{assessmentSource?.label ?? (assessmentPaths.length > 1 ? `${assessmentPaths.length} sources` : "Source")} → {assessmentNsr?.label ?? "receptor"}</p><h2>Propagation terms</h2></div><span className="equation">Lp = Lw + Dc − A</span></div>
                  <div className="slider-stack">
                    <label><span><b>Source distance</b><output>{distance} m</output></span><input type="range" min="5" max="250" value={distance} onChange={(event) => setDistance(Number(event.target.value))} /></label>
                    <label><span><b>Ground attenuation, Agr</b><output>{fixed(ground)} dB</output></span><input type="range" min="0" max="8" step="0.5" value={ground} onChange={(event) => setGround(Number(event.target.value))} /></label>
                    <label><span><b>Barrier attenuation, Abar</b><output>{fixed(barrier)} dB</output></span><input type="range" min="0" max="20" step="0.5" value={barrier} onChange={(event) => setBarrier(Number(event.target.value))} /></label>
                  </div>
                  <label className="toggle-row"><span><b>Façade reflection</b><small>+3 dB at receptor when applicable</small></span><input type="checkbox" checked={facade} onChange={(event) => setFacade(event.target.checked)} /></label>
                  <div className="attenuation-ledger">
                    <span><small>Geometric divergence</small><b>−{fixed(result.divergence)} dB</b></span>
                    <span><small>Directivity correction</small><b>+{fixed(result.directivityCorrection)} dB</b></span>
                    <span><small>Ground + barrier</small><b>−{fixed(ground + barrier)} dB</b></span>
                  </div>
                </section>

                <section className="result-card">
                  <div><p className="eyebrow">Predicted at {assessmentNsr?.label ?? "selected receptor"}</p><h2>{fixed(result.specific)}<span>dB L<sub>Aeq,T</sub></span></h2><p>{assessmentPaths.length || quantity} source contribution{(assessmentPaths.length || quantity) === 1 ? "" : "s"} over the {period === "day" ? "16-hour day" : "15-minute night"} reference period</p></div>
                  <div className="result-side"><span className={`impact ${result.impact.tone}`}>{result.impact.code}</span><button onClick={() => setView("assessment")}>Continue to BS 4142 <span>→</span></button></div>
                </section>
              </div>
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
                  <label><span>Source contribution</span><select value={assessmentSourceId} disabled={!planSummary.sources.length} onChange={(event) => setAssessmentSourceId(event.target.value)}><option value="all">All mapped sources combined</option>{planSummary.sources.map((source) => <option key={source.id} value={source.id}>{source.label} · centre {(source.baseLevel + source.height / 2).toFixed(1)} m</option>)}</select></label>
                  <div className="scope-stat"><small>Included sources</small><strong>{assessmentPaths.length || (planSummary.paths.length ? 0 : quantity)}</strong><span>{assessmentSourceId === "all" ? "Combined logarithmically" : "Individual contribution"}</span></div>
                  <div className="scope-stat"><small>Nearest selected path</small><strong>{mappedDistance ? `${mappedDistance.toFixed(1)} m` : "—"}</strong><span>{assessmentNsr ? `${assessmentNsr.label} at ${assessmentNsr.height.toFixed(1)} m` : "Complete linked geometry"}</span></div>
                </div>
                {receptorPaths.length > 0 && <div className="assessment-paths" aria-label="Mapped source paths for selected receptor"><span>Inspect contribution</span><button className={assessmentSourceId === "all" ? "active" : ""} onClick={() => setAssessmentSourceId("all")}><b>All sources</b><small>{receptorPaths.length} paths</small></button>{[...receptorPaths].sort((a, b) => a.horizontalDistance - b.horizontalDistance).map((path) => <button key={path.sourceId} className={assessmentSourceId === path.sourceId ? "active" : ""} onClick={() => setAssessmentSourceId(path.sourceId)}><b>{path.sourceLabel}</b><small>{path.horizontalDistance.toFixed(1)} m horizontal · {path.slantDistance.toFixed(1)} m 3D</small></button>)}</div>}
              </section>
              <div className="assessment-grid">
                <section className="card assessment-inputs">
                  <div className="card-header"><div><p className="eyebrow">Temporal correction</p><h2>Assessment period</h2></div></div>
                  <div className="segment-control" role="group" aria-label="Assessment period"><button className={period === "day" ? "active" : ""} onClick={() => setPeriod("day")}>Day · 07:00–23:00</button><button className={period === "night" ? "active" : ""} onClick={() => setPeriod("night")}>Night · 23:00–07:00</button></div>
                  <label className="range-field"><span><b>Equipment on-time</b><output>{runtime} min</output></span><input type="range" min="5" max={period === "day" ? 960 : 900} step="5" value={runtime} onChange={(event) => setRuntime(Number(event.target.value))} /></label>
                  <label className="range-field"><span><b>Representative background, L<sub>A90,T</sub></b><output>{background} dB</output></span><input type="range" min="20" max="60" value={background} onChange={(event) => setBackground(Number(event.target.value))} /></label>
                  <div className="calculation-strip"><span>Steady at {assessmentNsr?.label ?? "receptor"} <b>{fixed(result.steadySpecific)} dB</b></span><span>On-time correction <b>{fixed(result.timeCorrection)} dB</b></span><span>Specific level <b>{fixed(result.specific)} dB</b></span></div>
                </section>

                <section className="card corrections-card">
                  <div className="card-header"><div><p className="eyebrow">Acoustic character</p><h2>Rating corrections</h2></div><strong className="correction-total">+{result.characterCorrection} dB</strong></div>
                  <Correction label="Tonality" value={tonality} values={[0, 2, 4, 6]} onChange={setTonality} note="Subjective method" />
                  <Correction label="Impulsivity" value={impulsivity} values={[0, 3, 6, 9]} onChange={setImpulsivity} note="Perceptibility at receptor" />
                  <Correction label="Intermittency" value={intermittency} values={[0, 3]} onChange={setIntermittency} note="Identifiable on/off character" />
                  <Correction label="Other character" value={otherCharacter} values={[0, 3]} onChange={setOtherCharacter} note="Readily distinctive" />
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
                  <div className="report-brand"><span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span> ACOUSTICFIELD</div>
                  <span className="draft-stamp">DRAFT FOR REVIEW</span>
                  <p>Environmental Sound Assessment</p><h2>{project || "Untitled project"}</h2>
                  <div className="report-meta"><span><small>Reference</small>AF-2026-001</span><span><small>Revision</small>01</span><span><small>Date</small>07 August 2026</span><span><small>Prepared by</small>Acoustic practitioner</span></div>
                </header>
                <section className="report-section"><span className="section-no">01</span><div><h3>Executive summary</h3><p>A model was prepared to predict sound from <b>{assessmentPaths.length || quantity} × {sourceName}</b> at <b>{assessmentNsr?.label ?? "the selected receptor"}</b>{assessmentNsr ? ` (${assessmentNsr.receptorType}, ${assessmentNsr.height.toFixed(1)} m assessment height)` : ""}. Under the stated favourable propagation assumptions, the specific sound level is <b>{fixed(result.specific)} dB L<sub>Aeq,T</sub></b> and the rating level is <b>{fixed(result.rating)} dB L<sub>Ar,Tr</sub></b>.</p><div className={`report-finding ${result.impact.tone}`}><span>{result.excess > 0 ? "+" : ""}{fixed(result.excess, 0)} dB</span><p><b>{result.impact.label}.</b> This comparison is subject to the acoustic context and an indicative combined uncertainty of ±{fixed(result.uncertainty)} dB.</p></div></div></section>
                <section className="report-section"><span className="section-no">02</span><div><h3>Standards and method</h3><p>The calculation workflow references the following current UK adoptions and regulatory guidance. The licensed standards remain authoritative and must be consulted by the assessor.</p><div className="standards-table">
                  <a href="https://knowledge.bsigroup.com/products/methods-for-rating-and-assessing-industrial-and-commercial-sound" target="_blank" rel="noreferrer"><span>BS 4142:2014+A1:2019</span><b>Rating and assessment</b><em>Current</em></a>
                  <a href="https://knowledge.bsigroup.com/products/acoustics-attenuation-of-sound-during-propagation-outdoors-engineering-method-for-the-prediction-of-sound-pressure-levels-outdoors" target="_blank" rel="noreferrer"><span>BS ISO 9613-2:2024</span><b>Outdoor propagation</b><em>Current · under review</em></a>
                  <a href="https://knowledge.bsigroup.com/products/acoustics-determination-of-sound-power-levels-of-noise-sources-using-sound-pressure-engineering-methods-for-an-essentially-free-field-over-a-reflecting-plane-2/tracked-changes" target="_blank" rel="noreferrer"><span>BS EN ISO 3744:2026</span><b>Sound power determination</b><em>Current</em></a>
                  <a href="https://knowledge.bsigroup.com/products/acoustics-declaration-and-verification-of-noise-emission-values-of-machinery-and-equipment" target="_blank" rel="noreferrer"><span>BS EN ISO 4871:2009</span><b>Noise emission declaration</b><em>Current</em></a>
                  <a href="https://knowledge.bsigroup.com/products/road-traffic-noise-reducing-devices-test-method-for-determining-the-acoustic-performance-intrinsic-characteristics-sound-absorption-under-diffuse-sound-field-conditions" target="_blank" rel="noreferrer"><span>BS EN 1793-1:2025</span><b>Barrier absorption test data</b><em>Current</em></a>
                </div></div></section>
                <section className="report-section"><span className="section-no">03</span><div><h3>Linked drawings and 3D geometry</h3><div className="report-data-grid"><ReportDatum label="Detail drawing" value={planSummary.detailDrawing.fileName} /><ReportDatum label="Detail scale" value={planSummary.detailDrawing.calibrated ? "Two-point calibrated" : "Not calibrated"} /><ReportDatum label="3D noise sources" value={`${planSummary.sources.length}`} /><ReportDatum label="Receptor drawing" value={planSummary.siteDrawing.fileName} /><ReportDatum label="Receptor scale" value={planSummary.siteDrawing.calibrated ? "Two-point calibrated" : "Not calibrated"} /><ReportDatum label="Mapped paths" value={`${planSummary.paths.length}`} /></div>{planSummary.sources.length > 0 && <><h4>Three-dimensional noise sources</h4><table><thead><tr><th>Reference</th><th>Footprint W × D</th><th>Base level</th><th>Block height</th><th>Acoustic centre</th></tr></thead><tbody>{planSummary.sources.map((source) => <tr key={source.id}><td>{source.label}</td><td>{fixed(source.width)} × {fixed(source.depth)} m</td><td>{fixed(source.baseLevel)} m</td><td>{fixed(source.height)} m</td><td>{fixed(source.baseLevel + source.height / 2)} m</td></tr>)}</tbody></table></>}{planSummary.nsrs.length > 0 && <><h4>Noise-sensitive receptors</h4><table><thead><tr><th>Reference</th><th>Type</th><th>Assessment height</th></tr></thead><tbody>{planSummary.nsrs.map((nsr) => <tr key={nsr.id}><td>{nsr.label}</td><td>{nsr.receptorType}</td><td>{fixed(nsr.height)} m</td></tr>)}</tbody></table></>}{planSummary.walls.length > 0 && <><h4>Acoustic walls</h4><table><thead><tr><th>Reference</th><th>Construction</th><th>Base</th><th>Height</th><th>Top level</th><th>Face</th><th>DLα / DLR</th></tr></thead><tbody>{planSummary.walls.map((wall) => <tr key={wall.id}><td>{wall.label}</td><td>{wall.construction}</td><td>{fixed(wall.baseLevel)} m</td><td>{fixed(wall.height)} m</td><td>{fixed(wall.baseLevel + wall.height)} m</td><td>{wall.surface}</td><td>{wall.absorptionIndex} / {wall.insulationIndex} dB</td></tr>)}</tbody></table></>}{planSummary.paths.length > 0 && <><h4>Mapped source-to-receptor paths</h4><table><thead><tr><th>Source</th><th>NSR</th><th>Horizontal distance</th><th>3D slant distance</th></tr></thead><tbody>{planSummary.paths.map((path) => <tr key={`${path.sourceId}-${path.nsrId}`}><td>{path.sourceLabel}</td><td>{path.nsrLabel}</td><td>{fixed(path.horizontalDistance)} m</td><td>{fixed(path.slantDistance)} m</td></tr>)}</tbody></table></>}</div></section>
                <section className="report-section"><span className="section-no">04</span><div><h3>Source and propagation data</h3><div className="report-data-grid"><ReportDatum label="Source LwA" value={`${fixed(result.sourceLwA)} dB`} /><ReportDatum label="Included sources" value={`${assessmentPaths.length || quantity}`} /><ReportDatum label="Assessed NSR" value={assessmentNsr?.label ?? "Not mapped"} /><ReportDatum label="Nearest path" value={mappedDistance ? `${mappedDistance.toFixed(1)} m` : `${distance} m`} /><ReportDatum label="Ground attenuation" value={`${fixed(ground)} dB`} /><ReportDatum label="Barrier attenuation" value={`${fixed(barrier)} dB`} /></div><table><thead><tr><th>Octave band, Hz</th>{octaveBands.map((band) => <th key={band}>{band}</th>)}</tr></thead><tbody><tr><td>Sound power Lw, dB</td>{bands.map((band, index) => <td key={octaveBands[index]}>{fixed(band)}</td>)}</tr><tr><td>Predicted receptor Lp, dB</td>{result.receiverBands.map((band, index) => <td key={octaveBands[index]}>{fixed(band)}</td>)}</tr></tbody></table></div></section>
                <section className="report-section"><span className="section-no">05</span><div><h3>BS 4142 calculation record</h3><div className="calculation-record"><span>Specific sound level <b>{fixed(result.specific)} dB</b></span><span>Character correction <b>+{result.characterCorrection} dB</b></span><span>Rating level <b>{fixed(result.rating)} dB</b></span><span>Background sound level <b>{fixed(background)} dB</b></span><span className="total">Rating minus background <b>{result.excess > 0 ? "+" : ""}{fixed(result.excess)} dB</b></span></div><h4>Professional review items</h4><ul className="review-list"><li><span>□</span> Confirm source data, operating condition and applicable equipment noise test code.</li><li><span>□</span> Validate imported drawing scale, receptor coordinates and assessment heights.</li><li><span>□</span> Check barrier geometry and declared absorption/insulation data against supplier evidence.</li><li><span>□</span> Validate terrain, screening, reflection, ground and meteorological assumptions.</li><li><span>□</span> Establish a representative background level from a documented survey.</li><li><span>□</span> Justify character corrections and evaluate the full acoustic context.</li><li><span>□</span> Complete project-specific uncertainty and mitigation sensitivity analyses.</li></ul></div></section>
                <footer className="report-footer"><p><b>Important:</b> This document is a calculation-assisted draft, not a certificate of conformity. It must be checked and signed by a competent acoustic practitioner before planning, permitting, procurement or legal reliance.</p><span>AF-2026-001 · Rev 01</span></footer>
              </article>
            </>
          )}
        </section>
      </div>
    </main>
  );
}

function Correction({ label, value, values, onChange, note }: { label: string; value: number; values: number[]; onChange: (value: number) => void; note: string }) {
  return <div className="correction-row"><div><b>{label}</b><small>{note}</small></div><div className="correction-options">{values.map((option) => <button key={option} className={value === option ? "active" : ""} onClick={() => onChange(option)}>{option === 0 ? "None" : `+${option}`}</button>)}</div></div>;
}

function Uncertainty({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return <label className="uncertainty-row"><span>{label}</span><input type="range" min="0" max="5" step="0.1" value={value} onChange={(event) => onChange(Number(event.target.value))} /><output>±{fixed(value)} dB</output></label>;
}

function ReportDatum({ label, value }: { label: string; value: string }) {
  return <span><small>{label}</small><b>{value}</b></span>;
}
