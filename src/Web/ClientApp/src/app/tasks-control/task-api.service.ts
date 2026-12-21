import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
export interface TaskDto {
  taskID: number;
  taskTitle: string;
  taskDescription: string;
  teamID: number;
  assignedUserID: string | null;
  priority: string;
  status: string;
  dueDate: string;
  completedDate: string | null;
  cancelledDate: string | null;
  sourceType: string;
  sourceSystemCode: string | null;
  sourceEntityType: string | null;
  sourceEntityID: string | null;
  sourceURL: string | null;
  metricID: number | null;
  createdBy: string;
  createdDate: string;
  updatedBy: string | null;
  updatedDate: string | null;
  rowVersion: string;
  isNewForMe: boolean;
}

export interface TaskCommentDto {
  commentID: number;
  taskID: number;
  commentText: string;
  createdBy: string;
  createdDate: string;
}

export interface TaskHistoryDto {
  historyID: number;
  taskID: number;
  actionType: string;
  fieldName: string | null;
  oldValue: string | null;
  newValue: string | null;
  changedBy: string;
  changedDate: string;
}

export interface LookupItemDto {
  value: string;
  label: string;
  teamID?: number | null;
}


export interface TaskLookupsDto {
  teams: LookupItemDto[];
  people: LookupItemDto[];
  /** מזהה המשתמש המחובר — מגיע מהשרת, אינו קבוע בקוד הלקוח. */
  currentUserId: string | null;
  /** צוות המשתמש המחובר לפי מקור הנתונים הארגוני. */
  currentUserTeamId: number | null;
}

export interface TaskQuery {
  search?: string | null;
  status?: string[] | null;
  priority?: string[] | null;
  sourceType?: string[] | null;
  state?: string[] | null;
  teamID?: number[] | null;
  assignedUserID?: string[] | null;
  /** בחירה מפורשת בעובד אחראי — מבטלת את שקיעת הזהות של "המשימות שלי" (סעיף 7.3.5). */
  explicitAssignee?: boolean;
  dueFrom?: string | null;
  dueTo?: string | null;
  mineOnly?: boolean;
  overdueOnly?: boolean;
  metricFocus?: string | null;
  completionScope?: string | null;
  sortKey?: string | null;
  sortDirection?: string | null;
  skip?: number | null;
  take?: number | null;
}

export interface TaskMetricsDto {
  open: number;
  inProgress: number;
  late: number;
  highPriority: number;
  completed: number;
  completedOnTime: number;
  onTimeRatePercent: number | null;
  total: number;
}

export interface TaskPositionDto {
  position: number | null;
}

/** פריט בקטלוג המדדים — לבחירת "מזהה נתון" בטופס המשימה */
export interface MetricLookupItemDto {
  metricID: number;
  metricName: string;
}

export interface UpdateTaskRequest {
  taskTitle: string;
  taskDescription: string;
  teamID: number;
  assignedUserID: string | null;
  priority: string;
  dueDate: string;
  rowVersion: string;
}

export interface CreateTaskRequest {
  taskTitle: string;
  taskDescription?: string | null;
  teamID: number;
  assignedUserID?: string | null;
  priority: string;
  dueDate: string;
  sourceType?: string | null;
  sourceSystemCode?: string | null;
  sourceEntityType?: string | null;
  sourceEntityID?: string | null;
  sourceURL?: string | null;
  metricID?: number | null;
}

@Injectable({ providedIn: 'root' })
export class TaskApiService {
  private readonly http = inject(HttpClient);
  getAll(query: TaskQuery = {}): Observable<TaskDto[]> {
    return this.http.get<TaskDto[]>('/api/Tasks', { params: toParams(query) });
  }

  count(query: TaskQuery = {}): Observable<number> {
    return this.http.get<number>('/api/Tasks/count', { params: toParams(query) });
  }
  findPosition(taskId: number, query: TaskQuery = {}): Observable<TaskPositionDto> {
    return this.http.get<TaskPositionDto>(`/api/Tasks/${taskId}/position`, {
      params: toParams(query),
    });
  }

  getById(taskId: number): Observable<TaskDto> {
    return this.http.get<TaskDto>(`/api/Tasks/${taskId}`);
  }


  getMetrics(completionScope?: string | null): Observable<TaskMetricsDto> {
    const params: Record<string, string> = {};
    if (completionScope) params['completionScope'] = completionScope;
    return this.http.get<TaskMetricsDto>('/api/Tasks/metrics', { params });
  }

  getComments(taskId: number): Observable<TaskCommentDto[]> {
    return this.http.get<TaskCommentDto[]>(`/api/Tasks/${taskId}/comments`);
  }

  getHistory(taskId: number): Observable<TaskHistoryDto[]> {
    return this.http.get<TaskHistoryDto[]>(`/api/Tasks/${taskId}/history`);
  }

  getLookups(): Observable<TaskLookupsDto> {
    return this.http.get<TaskLookupsDto>('/api/Tasks/lookups');
  }

  /**
   * כל מזהה הנתונים מטבלת CTRL_Metrics — לבחירת "מזהה נתון" בטופס המשימה.
   * שליפה ישירה מהטבלה, ללא חישוב מדד וללא סינון לפי הרשאות תצוגה.
   */
  getMetricCatalog(): Observable<MetricLookupItemDto[]> {
    return this.http.get<MetricLookupItemDto[]>('/api/Tasks/lookups/metrics');
  }

  update(taskId: number, body: UpdateTaskRequest): Observable<TaskDto> {
    return this.http.put<TaskDto>(`/api/Tasks/${taskId}`, body);
  }
  changeStatus(taskId: number, status: string, rowVersion: string): Observable<TaskDto> {
    return this.http.put<TaskDto>(`/api/Tasks/${taskId}/status`, { status, rowVersion });
  }
  markViewed(taskId: number): Observable<void> {
    return this.http.post<void>(`/api/Tasks/${taskId}/view`, {});
  }
  addComment(taskId: number, commentText: string): Observable<TaskCommentDto> {
    return this.http.post<TaskCommentDto>(`/api/Tasks/${taskId}/comments`, { commentText });
  }
  create(body: CreateTaskRequest): Observable<TaskDto> {
    return this.http.post<TaskDto>('/api/Tasks', body);
  }
  getLastTaskView(): Observable<{ view: string }> {
    return this.http.get<{ view: string }>('/api/user-display-settings/last-task-view');
  }
  saveLastTaskView(view: string): Observable<void> {
    return this.http.put<void>('/api/user-display-settings/last-task-view', { view });
  }
}

function toParams(query: TaskQuery): HttpParams {
  let params = new HttpParams();

  for (const [key, value] of Object.entries(query)) {
    if (value === null || value === undefined || value === false || value === '') continue;

    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== null && item !== undefined && item !== '') {
          params = params.append(key, String(item));
        }
      }
      continue;
    }

    params = params.append(key, String(value));
  }

  return params;
}
