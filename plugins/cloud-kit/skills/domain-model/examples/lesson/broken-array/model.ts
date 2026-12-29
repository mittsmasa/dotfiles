export type Report = {
  id: string;
  title: string;
  deadline: Date;
};

export type LessonType = {
  id: string;
  name: string;
  shape: "single" | "multi";
  reportCount: { min: number; max?: number };
};

type LessonBase = {
  id: string;
  title: string;
  lessonType: LessonType;
};

export type Lesson =
  | (LessonBase & { shape: "single"; report: Report[] })
  | (LessonBase & { shape: "multi"; reports: Report[] });
