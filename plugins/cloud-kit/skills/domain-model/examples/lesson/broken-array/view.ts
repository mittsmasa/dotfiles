import type { Lesson, Report } from "./model.ts";

export const reportsOf = (lesson: Lesson): Report[] => {
  switch (lesson.shape) {
    case "single":
      return lesson.report;
    default:
      return lesson.reports;
  }
};
