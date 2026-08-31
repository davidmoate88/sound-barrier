import { emptyPlanSummary, type PlanSummary } from "./PlanWorkspace";

export type SourceAcousticModel = {
  description: string;
  bands: number[];
  directivity: number;
  groundAttenuation: number;
  barrierAttenuation: number;
  // "computed" (default) derives Abar per band from mapped wall geometry; "manual" uses
  // barrierAttenuation as a flat override. Optional so studies saved before this field existed
  // still parse — treat a missing value as "computed" at the point of use.
  barrierMode?: "computed" | "manual";
};

export type SourceGroup = { name: string; model: SourceAcousticModel; basis?: string; sourceUrl?: string };

export const defaultSourceModel: SourceAcousticModel = {
  description: "Equipment noise source",
  bands: [91, 94, 96, 95, 92, 88, 84, 79],
  directivity: 2,
  groundAttenuation: 0,
  barrierAttenuation: 0,
  barrierMode: "computed",
};

export const defaultSourceGroups: Record<string, SourceGroup> = {
  "pcs-worst-case": {
    name: "PCS — worst case",
    model: { description: "Power Conversion System (PCS) — maximum expected output", bands: [81.2, 81.1, 83.6, 76.2, 73, 70.8, 68, 64.1], directivity: 2, groundAttenuation: 0, barrierAttenuation: 0, barrierMode: "computed" },
    basis: "Converted from A-weighted octave-band data: 80 dB LWA overall.",
    sourceUrl: "https://www.machaire-energystorage.co.uk/media/xfmcsf2e/5511_r01_2025-03-05_machaire-bess-acoustic-assessment_v02-approved.pdf",
  },
  "bess-worst-case": {
    name: "BESS — worst case",
    model: { description: "Battery Energy Storage System (BESS) — maximum expected output", bands: [82.2, 76.1, 69.6, 64.2, 63, 56.8, 47, 42.1], directivity: 2, groundAttenuation: 0, barrierAttenuation: 0, barrierMode: "computed" },
    basis: "Converted from A-weighted octave-band data: 68 dB LWA overall (68.2 dB from rounded bands).",
    sourceUrl: "https://www.machaire-energystorage.co.uk/media/xfmcsf2e/5511_r01_2025-03-05_machaire-bess-acoustic-assessment_v02-approved.pdf",
  },
};

export type StudySnapshot = {
  project: string;
  preparedBy: string;
  planSummary: PlanSummary;
  assessmentNsrId: string;
  assessmentSourceId: string;
  modelSourceId: string;
  modelNsrId: string;
  sourceModels: Record<string, SourceAcousticModel>;
  sourceGroups: Record<string, SourceGroup>;
  sourceGroupAssignments: Record<string, string>;
  facade: boolean;
  runtime: number;
  period: "day" | "night";
  background: number;
  tonality: number;
  impulsivity: number;
  intermittency: number;
  otherCharacter: number;
  sourceUncertainty: number;
  modelUncertainty: number;
  backgroundUncertainty: number;
};

export function emptyStudySnapshot(): StudySnapshot {
  return {
    project: "Untitled study",
    preparedBy: "",
    planSummary: emptyPlanSummary,
    assessmentNsrId: "",
    assessmentSourceId: "all",
    modelSourceId: "",
    modelNsrId: "",
    sourceModels: {},
    sourceGroups: defaultSourceGroups,
    sourceGroupAssignments: {},
    facade: true,
    runtime: 60,
    period: "night",
    background: 34,
    tonality: 2,
    impulsivity: 0,
    intermittency: 3,
    otherCharacter: 0,
    sourceUncertainty: 1.5,
    modelUncertainty: 2.5,
    backgroundUncertainty: 1.2,
  };
}

export type StudyListItem = { id: string; name: string; preparedBy: string; updatedAt: string };
