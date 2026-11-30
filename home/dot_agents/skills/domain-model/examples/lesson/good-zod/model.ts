import { z } from "zod";

export const ReportSchema = z.object({
  id: z.string(),
  title: z.string(),
  deadline: z.coerce.date(),
});
export type Report = z.infer<typeof ReportSchema>;

export const LessonTypeSchema = z.object({
  id: z.string(),
  name: z.string(),
  shape: z.enum(["single", "multi"]),
  reportCount: z.object({ min: z.number(), max: z.number().optional() }),
});
export type LessonType = z.infer<typeof LessonTypeSchema>;

const base = { id: z.string(), title: z.string(), lessonType: LessonTypeSchema };

export const LessonSchema = z.discriminatedUnion("shape", [
  z.object({ ...base, shape: z.literal("single"), report: ReportSchema }),
  z.object({ ...base, shape: z.literal("multi"), reports: z.tuple([ReportSchema], ReportSchema) }),
]);
export type Lesson = z.infer<typeof LessonSchema>;
