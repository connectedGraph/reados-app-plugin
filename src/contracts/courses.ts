export interface CourseProgress {
  lessonId?: string;
  positionSeconds?: number;
  durationSeconds?: number;
  completed?: boolean;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface CourseLessonSummary {
  id: string;
  title: string;
  order?: number;
  available?: boolean;
  videoFileId?: string | null;
  lectureFileId?: string | null;
  subtitleFileId?: string | null;
  duration?: number;
  durationSeconds?: number;
  progress?: CourseProgress | null;
  [key: string]: unknown;
}

export interface CourseLessonDetail extends CourseLessonSummary {
  description?: string;
  files?: import('./index.ts').FileRecord[];
  [key: string]: unknown;
}

export interface CourseModule {
  id: string;
  title: string;
  order?: number;
  lessons: CourseLessonSummary[];
  [key: string]: unknown;
}

export interface CourseSummary {
  id: string;
  title: string;
  description?: string;
  enrolled?: boolean;
  teacher?: boolean;
  coverUrl?: string | null;
  taobaoUrl?: string | null;
  [key: string]: unknown;
}

export interface CourseDetail extends CourseSummary {
  modules: CourseModule[];
  progress?: Record<string, { position?: number; duration?: number; completed?: boolean }>;
  [key: string]: unknown;
}
