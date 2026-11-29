export type Report = {
  id: string;
  title?: string;
  deadline?: Date;
};

export type LessonType = {
  id: string;
  name: string;
  shape: string;
  reportCount: { min: number; max?: number };
};

export type Lesson = {
  id: string;
  title: string;
  lessonType?: LessonType;
  shape: "single" | "multi";
  report?: Report;
  reports?: Report[];
};
