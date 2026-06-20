import { z } from "zod";

export const EvidenceSourceSchema = z.object({
  schoolId: z.string(),
  scorecardField: z.string(),
  sourceUrl: z.string().url(),
});

export const EvidenceItemSchema = z.object({
  field: z.string(),
  value: z.union([z.number(), z.string(), z.null()]),
  source: EvidenceSourceSchema,
  asOf: z.string(),
});

export const QuestionSchema = z.object({
  studentProfile: z.object({
    budgetUsd: z.number().nonnegative(),
    intendedMajor: z.string(),
    stateResidence: z.string(),
    admissionRealism: z.enum(["reach", "match", "safety"]),
  }),
  candidateSchoolIds: z.array(z.string()).min(1),
});

export const OptionSchema = z.object({
  schoolId: z.string(),
  schoolName: z.string(),
  evidence: z.array(EvidenceItemSchema),
  pros: z.array(z.string()),
  cons: z.array(z.string()),
  optionConfidence: z.number().min(0).max(1),
});

export const DecisionRecordSchema = z
  .object({
    decisionId: z.string().uuid(),
    timestamp: z.string().datetime(),
    question: QuestionSchema,
    options: z.array(OptionSchema).min(1),
    chosen: z.object({ schoolId: z.string(), rationale: z.string() }),
    overallConfidence: z.object({
      modelConfidence: z.number().min(0).max(1),
      dataCompleteness: z.number().min(0).max(1),
    }),
    evidenceSnapshotKey: z.string(),
  })
  .refine((r) => r.options.some((o) => o.schoolId === r.chosen.schoolId), {
    message: "chosen.schoolId must match one of options[].schoolId",
    path: ["chosen", "schoolId"],
  });

export type DecisionRecord = z.infer<typeof DecisionRecordSchema>;
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;
export type Question = z.infer<typeof QuestionSchema>;
