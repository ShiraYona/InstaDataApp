/**
 * מודל התצוגה של מסך המשימות — המקום היחיד שבו הוא מוגדר.
 * תואם ל-TaskDto מהשרת (task-api.service.ts).
 * ממשקי ההיסטוריה, ההערות והקטלוגים מוגדרים ב-tasks-control.component.ts,
 * כי הם תלויים בשדות ובסוגים הפנימיים של המסך.
 */
export interface Task {
  TaskID: number;
  TaskTitle: string;
  TaskDescription: string;
  TeamID: number;
  AssignedUserID: string | null;
  Priority: Priority;
  Status: Status;
  DueDate: string;
  CompletedDate: string | null;
  CancelledDate: string | null;
  SourceType: Source;
  SourceSystemCode: string | null;
  SourceEntityType: string | null;
  SourceEntityID: string | null;
  SourceURL: string | null;
  MetricID: number | null;
  CreatedBy: string;
  CreatedDate: string;
  UpdatedBy: string | null;
  UpdatedDate: string | null;
  RowVersion: string;
}

export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type Status = 'OPEN' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type Source = 'MANUAL' | 'DASHBOARD' | 'EXTERNAL';
