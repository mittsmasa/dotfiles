import type { Lesson, Report } from "./model.ts";

const assertNever = (value: never): never => {
  throw new Error(`unknown shape: ${JSON.stringify(value)}`);
};

export const reportsOf = (lesson: Lesson): Report[] => {
  switch (lesson.shape) {
    case "single":
      return [lesson.report];
    case "multi":
      return lesson.reports;
    default:
      return assertNever(lesson);
  }
};

export const nextDeadline = (lesson: Lesson): Date => {
  switch (lesson.shape) {
    case "single":
      return lesson.report.deadline;
    case "multi":
      return lesson.reports.map((r) => r.deadline).sort((a, b) => a.getTime() - b.getTime())[0];
  }
};
