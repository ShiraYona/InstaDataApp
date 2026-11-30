import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, ElementRef, HostListener, inject, Injector, OnDestroy, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router } from '@angular/router';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { CheckboxModule } from 'primeng/checkbox';
import { DatePickerModule } from 'primeng/datepicker';
import { SelectModule } from 'primeng/select';
import { MultiSelectModule } from 'primeng/multiselect';
import { ConfirmationService } from 'primeng/api';
import { MessageModule } from 'primeng/message';
import { Subject, catchError, filter, forkJoin, of, switchMap, takeUntil } from 'rxjs';
import { NotificationService } from '../shared/services/notification.service';
import {
  TaskApiService,
  TaskCommentDto,
  TaskDto,
  TaskHistoryDto,
  TaskMetricsDto,
  TaskQuery,
} from './task-api.service';
import { CreateTaskComponent } from '../create-task/create-task.component';
import { metricLabel, sourceTypeLabel, sourceViewOf, TaskSourceView } from './task-source';
// מודל התצוגה מוגדר במקום אחד בלבד (task.model.ts) ומיובא לכאן — כולל
// סוגי הבסיס שהוא נשען עליהם. ייצוא חוזר (re-export) שומר על ה-API הקיים
// למי שממשיך לייבא אותם מהקומפוננטה.
export type { Priority, Source, Status } from './task.model';
import type { Priority, Source, Status } from './task.model';
import { Task } from './task.model';

export type Role = 'admin' | 'manager' | 'employee';
export type View = 'ALL' | 'MY_TASKS' | 'TEAM' | 'OVERDUE';
export type MetricKey = 'open' | 'progress' | 'late' | 'high' | 'completed' | 'rate';
export type Deadline = '' | 'late' | 'today' | 'soon';

export type TaskField =
  | 'TaskTitle'
  | 'TaskDescription'
  | 'TeamID'
  | 'AssignedUserID'
  | 'Priority'
  | 'DueDate'
  | 'Status'
  | 'CompletedDate'
  | 'CancelledDate';

export interface Team {
  id: number;
  name: string;
}

export interface Person {
  id: string;
  name: string;
  team: number;
}

export interface HistoryEntry {
  HistoryID: number;
  TaskID: number;
  ActionType: 'CREATE' | 'UPDATE' | 'STATUS_CHANGE' | 'REASSIGN';
  FieldName: TaskField | null;
  OldValue: string | null;
  NewValue: string | null;
  ChangedBy: string;
  ChangedDate: string;
}

export interface CommentEntry {
  CommentID: number;
  TaskID: number;
  CommentText: string;
  CreatedBy: string;
  CreatedDate: string;
}

interface SelectOption {
  value: string | null;
  label: string;
}

export { Task };

interface TaskStore {
  tasks: Task[];
  comments: CommentEntry[];
  histories: HistoryEntry[];
}

/** מסנן רב-ערכי — בחירה מרובה. רשימה ריקה = "הכל". */
type MultiFilterKey = 'status' | 'priority' | 'team' | 'worker' | 'source' | 'state';

interface Filters {
  status: string[];
  priority: string[];
  team: string[];
  worker: string[];
  dueFrom: string;
  dueTo: string;
  source: string[];
  state: string[];
}

interface Kpi {
  key: MetricKey;
  label: string;
  n: string | number;
}

interface DetailTab {
  key: string;
  label: string;
}

type StatusTransition = { status: Status; label: string; primary: boolean };

type FormKey = keyof FormModel;
type FormErrors = Partial<Record<FormKey, string>>;

interface FormModel {
  title: string;
  description: string;
  team: string;
  assigned: string;
  priority: Priority;
  due: string;
}


/** סעיף 7.3.2 — תצוגת ברירת מחדל בהיעדר ערך שמור בשרת. */
const DEFAULT_VIEW: View = 'MY_TASKS';

const EMPTY_FILTERS = (): Filters => ({
  status: [],
  priority: [],
  team: [],
  worker: [],
  dueFrom: '',
  dueTo: '',
  source: [],
  state: [],
});

const TRANSITIONS: Record<Status, Status[]> = {
  OPEN: ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  IN_PROGRESS: ['OPEN', 'COMPLETED', 'CANCELLED'],
  COMPLETED: ['OPEN'],
  CANCELLED: ['OPEN'],
};

const STATUS_LABELS: Record<Status, string> = {
  OPEN: 'פתוחה',
  IN_PROGRESS: 'בטיפול',
  COMPLETED: 'הושלמה',
  CANCELLED: 'בוטלה',
};

const PRIORITY_LABELS: Record<Priority, string> = {
  LOW: 'נמוכה',
  MEDIUM: 'בינונית',
  HIGH: 'גבוהה',
  URGENT: 'דחופה',
};

const SOURCE_LABELS: Record<Source, string> = {
  MANUAL: 'ידנית',
  DASHBOARD: 'לוח בקרה',
  EXTERNAL: 'מערכת חיצונית',
};

const DEADLINE_LABELS: Record<Exclude<Deadline, ''>, string> = {
  late: 'באיחור',
  today: 'היום',
  soon: 'קרוב ליעד',
};

const DETAIL_DEADLINE_LABELS: Record<Exclude<Deadline, ''>, string> = {
  late: 'באיחור',
  today: 'להשלמה היום',
  soon: 'מתקרבת ליעד',
};

const HISTORY_LABELS: Record<HistoryEntry['ActionType'], string> = {
  CREATE: 'יצירת משימה',
  UPDATE: 'עדכון פרטי משימה',
  STATUS_CHANGE: 'שינוי סטטוס',
  REASSIGN: 'שינוי שיוך',
};

const HISTORY_FIELD_LABELS: Record<TaskField, string> = {
  TaskTitle: 'נושא',
  TaskDescription: 'תיאור',
  TeamID: 'צוות',
  AssignedUserID: 'עובד אחראי',
  Priority: 'עדיפות',
  DueDate: 'תאריך יעד',
  Status: 'סטטוס',
  CompletedDate: 'מועד השלמה',
  CancelledDate: 'מועד ביטול',
};

const SORT_COLUMNS: { key: keyof Task; label: string }[] = [
  { key: 'TaskID', label: 'מזהה' },
  { key: 'TaskTitle', label: 'נושא המשימה' },
  { key: 'SourceType', label: 'מקור' },
  { key: 'TeamID', label: 'צוות' },
  { key: 'AssignedUserID', label: 'אחראי' },
  { key: 'Priority', label: 'עדיפות' },
  { key: 'Status', label: 'סטטוס' },
  { key: 'CreatedDate', label: 'נוצרה' },
  { key: 'DueDate', label: 'תאריך יעד' },
];

const VIEW_TABS: { key: View; label: string }[] = [
  { key: 'ALL', label: 'כל המשימות' },
  { key: 'MY_TASKS', label: 'המשימות שלי' },
  { key: 'TEAM', label: 'משימות הצוות' },
  { key: 'OVERDUE', label: 'משימות באיחור' },
];

/** סעיף 7.3.3 — תקופות ההשלמה המוגדרות באפיון: 7 / 30 / 90 ימים בלבד */
const COMPLETION_SCOPES: { value: string; label: string }[] = [
  { value: '', label: 'כל המשימות' },
  { value: 'LAST_7', label: '7 ימים אחרונים' },
  { value: 'LAST_30', label: '30 ימים אחרונים' },
  { value: 'LAST_90', label: '90 ימים אחרונים' },
];

const PAGE_SIZE = 20;

function withAllOption(
  options: readonly { value: string; label: string }[],
): SelectOption[] {
  return [{ value: null, label: 'הכל' }, ...options];
}

const MIN_DROPDOWN_WIDTH = 190;

const METRIC_FOCUS_QUERY: Record<Exclude<MetricKey, ''>, string> = {
  open: 'OPEN',
  progress: 'PROGRESS',
  late: 'LATE',
  high: 'HIGH',
  completed: 'COMPLETED',
  rate: 'ON_TIME_COMPLETED',   // ← שינוי מ-'LATE_COMPLETED'
};

const MAX_TITLE = 150;
const MAX_DESCRIPTION = 2000;

/** סעיף 7.4.9 — נוסח שגיאת עדכון מקבילי (RowVersion) */
const CONCURRENCY_MESSAGE = 'פרטי המשימה עודכנו על ידי משתמש אחר. יש לרענן את הנתונים ולנסות שוב';

function today(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const val = (k: string) => parts.find((p) => p.type === k)?.value ?? '';
  return `${val('year')}-${val('month')}-${val('day')}`;
}

function datePlus(days: number): string {
  const d = new Date(`${today()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string): number {
  return Math.round(
    (new Date(`${a}T12:00:00Z`).getTime() - new Date(`${b}T12:00:00Z`).getTime()) / 86400000,
  );
}
function isoDay(value: string | null): string {
  return value ? value.slice(0, 10) : '';
}

function fromDto(dto: TaskDto): Task {
  return {
    TaskID: dto.taskID,
    TaskTitle: dto.taskTitle,
    TaskDescription: dto.taskDescription ?? '',
    TeamID: dto.teamID,
    AssignedUserID: dto.assignedUserID,
    Priority: dto.priority as Priority,
    Status: dto.status as Status,
    DueDate: isoDay(dto.dueDate),
    CompletedDate: dto.completedDate,
    CancelledDate: dto.cancelledDate,
    SourceType: dto.sourceType as Source,
    SourceSystemCode: dto.sourceSystemCode,
    SourceEntityType: dto.sourceEntityType,
    SourceEntityID: dto.sourceEntityID,
    SourceURL: dto.sourceURL,
    MetricID: dto.metricID,
    CreatedBy: dto.createdBy,
    CreatedDate: dto.createdDate,
    UpdatedBy: dto.updatedBy,
    UpdatedDate: dto.updatedDate,
    RowVersion: dto.rowVersion,
  };
}

function historyFromDto(dto: TaskHistoryDto): HistoryEntry {
  return {
    HistoryID: dto.historyID,
    TaskID: dto.taskID,
    ActionType: dto.actionType as HistoryEntry['ActionType'],
    FieldName: dto.fieldName as TaskField | null,
    OldValue: dto.oldValue,
    NewValue: dto.newValue,
    ChangedBy: dto.changedBy,
    ChangedDate: dto.changedDate,
  };
}

function appendUnique(existing: Task[], incoming: Task[]): Task[] {
  const ids = new Set(existing.map((t) => t.TaskID));
  return [...existing, ...incoming.filter((t) => !ids.has(t.TaskID))];
}

function commentFromDto(dto: TaskCommentDto): CommentEntry {
  return {
    CommentID: dto.commentID,
    TaskID: dto.taskID,
    CommentText: dto.commentText,
    CreatedBy: dto.createdBy,
    CreatedDate: dto.createdDate,
  };
}

@Component({
  selector: 'app-tasks-control',
  standalone: true,
  imports: [
    CommonModule,
    MessageModule,
    FormsModule,
    ProgressSpinnerModule,
    ConfirmDialogModule,
    CheckboxModule,
    DatePickerModule,
    SelectModule,
    MultiSelectModule,
    CreateTaskComponent,
  ],
  providers: [ConfirmationService],
  templateUrl: './tasks-control.component.html',
  styleUrl: './tasks-control.component.scss',
})
export class TasksControlComponent implements OnInit, OnDestroy {
  private readonly api = inject(TaskApiService);
  private readonly notify = inject(NotificationService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly injectorRef = inject(Injector);
  private readonly elRef = inject(ElementRef<HTMLElement>);
  private readonly router = inject(Router);

  readonly viewTabs = VIEW_TABS;
  readonly sortColumns = SORT_COLUMNS;
  readonly periods = COMPLETION_SCOPES;

  readonly statusLabels = STATUS_LABELS;
  readonly priorityLabels = PRIORITY_LABELS;
  readonly sourceLabels = SOURCE_LABELS;
  readonly deadlineLabels = DEADLINE_LABELS;
  readonly detailDeadlineLabels = DETAIL_DEADLINE_LABELS;
  readonly historyLabels = HISTORY_LABELS;
  readonly historyFieldLabels = HISTORY_FIELD_LABELS;

  readonly statusOptions = (Object.keys(STATUS_LABELS) as Status[]).map((k) => ({
    value: k,
    label: STATUS_LABELS[k],
  }));
  readonly priorityOptions = (Object.keys(PRIORITY_LABELS) as Priority[]).map((k) => ({
    value: k,
    label: PRIORITY_LABELS[k],
  }));
  readonly sourceOptions = (Object.keys(SOURCE_LABELS) as Source[]).map((k) => ({
    value: k,
    label: SOURCE_LABELS[k],
  }));
  readonly stateLabels: Record<string, string> = {
    late: 'באיחור',
    today: 'להשלמה היום',
    soon: 'מתקרבת ליעד',
  };
  readonly stateOptions = Object.keys(this.stateLabels).map((k) => ({
    value: k,
    label: this.stateLabels[k],
  }));

  private readonly store = signal<TaskStore>({ tasks: [], comments: [], histories: [] });
  readonly loading = signal(true);
  readonly loadError = signal(false);
  /**
   * סעיף 7.3.8 — כשל בחישוב המדדים מסומן בנפרד מכשל ברשימה.
   * הרשימה מוצגת גם כשהמדדים נכשלו, ולהפך.
   */
  readonly metricsError = signal(false);
  readonly metricsLoading = signal(false);
  /** ממתינים לתוצאת רענון המדדים בלבד (לחיצה על "ניסיון חוזר" במדדים) */
  private metricsRetryWaiters: ((success: boolean) => void)[] = [];

  private readonly teamsSignal = signal<Team[]>([]);
  private readonly peopleSignal = signal<Person[]>([]);
  get teams(): Team[] {
    return this.teamsSignal();
  }
  get people(): Person[] {
    return this.peopleSignal();
  }
  readonly role = signal<Role>('admin');
  /**
   * סעיף 7.3.2 — זהות המשתמש המחובר ושיוך הצוות שלו מגיעים מהשרת
   * (api/Tasks/lookups) ולא מקבוע בקוד (#33). אתר ה-signal הוא הזהות
   * שהשרת דיווח; השיוך יכול להיות מוחלף ידנית רק לצורך בחירת "עובד אחראי".
   */
  readonly currentUserId = signal<string | null>(null);
  readonly user = signal<string | null>(null);
  /** צוות המשתמש המחובר — לפי מקור הנתונים הארגוני. */
  readonly teamRole = signal<number | null>(null);
  readonly view = signal<View>(DEFAULT_VIEW);
  readonly period = signal<string>('');
  readonly keyword = signal('');
  readonly filters = signal<Filters>(EMPTY_FILTERS());
  readonly sort = signal<keyof Task>('DueDate');
  readonly direction = signal<'asc' | 'desc'>('asc');
  readonly loaded = signal(PAGE_SIZE);
  readonly metricFocus = signal<MetricKey | ''>('');
  readonly commentsDraft = signal('');
  readonly modalTitle = signal<string | null>(null);
  /** האם חלון "משימה חדשה" (קומפוננטת create-task) פתוח */
  readonly showCreateTask = signal(false);
  /** בחירת טווח תאריך יעד בלוח השנה — נשמרת כאובייקט תאריך לתצוגת p-datepicker */
  readonly dueFromDate = signal<Date | null>(null);
  readonly dueToDate = signal<Date | null>(null);
  readonly detailId = signal<number | null>(null);
  readonly detailTab = signal('info');
  /** סעיף 7.4.3 — תפריט "שינוי סטטוס" בראש מסך הפרטים */
  readonly statusMenuOpen = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly form = signal<FormModel | null>(null);
  readonly working = signal(false);
  readonly formErrors = signal<FormErrors>({});
  readonly creating = signal(false);
  /**
   * צילום מצב הטופס לצורך זיהוי "שינויים שלא נשמרו" (סעיפים 7.2.4 ו-7.4.4).
   * אובייקט ולא מחרוזת JSON: השוואה שדה-מול-שדה אינה תלויה בסדר המפתחות
   * ובמרווחים, ולכן אינה מדווחת על "שינויים" שלא קרו (#34).
   */
  private readonly formSnapshot = signal<FormModel | null>(null);

  /** יעד הקישור הישיר (/tasks/:id) — נשמר גם אם המשימה טרם נטענה לרשימה */
  private readonly routeTaskId = signal<number | null>(null);
  /** פתיחת המשימה מהכתובת מתבצעת רק לאחר שהרשימה הראשונה נטענה */
  private listReady = false;
  private routeIdPending: number | null = null;
  /** מיקום הגלילה ומיקום המסך בזמן פתיחת המשימה — משוחזר בחזרה לרשימה */
  private listScrollTop = 0;
  private listWindowY = 0;
  /** האם להחזיר את מיקום הגלילה ברגע שהרשימה תסיים להיטען */
  private restoreScrollPending = false;

  ngOnInit(): void {
    this.loadLookups();
    this.loadLastTaskView();
    this.wireTableRequests();
    this.wireRouteTaskId();
  }
  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }
  private readonly listReq = new Subject<'reset' | 'append'>();
  private readonly metricsReq = new Subject<void>();
  private readonly destroy$ = new Subject<void>();
  readonly loadingMore = signal(false);
  readonly totalCount = signal(0);
  /** מזהי בקשות רענון — כדי לדעת אם התשובה שמגיעה שייכת לרענון האחרון */
  private resetRequestId = 0;
  /** ממתינים לתוצאת הרענון הידני (סעיף 7.3.8) */
  private listResetWaiters: { id: number; ok: (success: boolean) => void }[] = [];
  private wireTableRequests(): void {
    this.listReq
      .pipe(
        switchMap((mode) => {
          if (mode === 'reset') this.loading.set(true);
          else this.loadingMore.set(true);
          const requestId = mode === 'reset' ? ++this.resetRequestId : this.resetRequestId;
          const query =
            mode === 'append'
              ? { ...this.buildQuery(), skip: this.store().tasks.length, take: PAGE_SIZE }
              : this.buildQuery();
          return forkJoin({
            mode: of(mode),
            requestId: of(requestId),
            rows: this.api.getAll(query).pipe(
              catchError((err) => {
                console.error('טעינת משימות נכשלה', err);
                this.notify.error('שגיאה בטעינת המשימות מהשרת');
                return of(null);
              }),
            ),
            total: this.api.count(query).pipe(catchError(() => of(null))),
          });
        }),
        takeUntil(this.destroy$),
      )
      .subscribe(({ mode, requestId, rows, total }) => {
        if (mode === 'reset') {
          this.loadError.set(rows === null);
          if (rows) this.store.update((s) => ({ ...s, tasks: rows.map(fromDto) }));
          if (total !== null) this.totalCount.set(total);
          this.loading.set(false);
          this.onListResetLoaded();
          this.settleResetWaiters(requestId, rows !== null);
          return;
        }
        if (rows) {
          this.store.update((s) => ({ ...s, tasks: appendUnique(s.tasks, rows.map(fromDto)) }));
        }
        if (total !== null) this.totalCount.set(total);
        this.loadingMore.set(false);
      });

    this.metricsReq
      .pipe(
        switchMap(() => {
          this.metricsLoading.set(true);
          return this.api.getMetrics(this.period()).pipe(
            catchError((err) => {
              console.error('טעינת מדדים נכשלה', err);
              return of(null);
            }),
          );
        }),
        takeUntil(this.destroy$),
      )
      .subscribe((m) => {
        this.metricsLoading.set(false);
        // סעיף 7.3.8 — כשל במדדים לא משפיע על הרשימה, אלא מסומן ומוצג ליד המדדים
        this.metricsError.set(m === null);
        if (m) this.metrics.set(m);
        this.settleMetricsWaiters(m !== null);
      });
    // "טען עוד" משנה את loaded דרך listReq('append') — ולכן loaded אינו נרשם
    // כתלות של ה-effect. אחרת כל טעינה נוספת הייתה מפעילה בקשת reset מלאה,
    // מחזירה loaded ל-20 ומוחקת את השורות שנטענו.
    this.track(() => [
      this.view(),
      this.keyword(),
      this.filters(),
      this.sort(),
      this.direction(),
      this.metricFocus(),
      this.period(),
    ]);

    // הבקשה הראשונה נשלחת ע"י ה-effect עצמו (הרצה ראשונית של effect קורית
    // מיד עם ההרשמה), ולכן אין צורך בקריאה נוספת כאן — היא הייתה יוצרת
    // בקשת reset כפולה בכל כניסה למסך.
  }
  /**
   * משלים את הממתינים לרענון. בקשה שמזהה של ניסיון קודם (שבוטל ב-switchMap)
   * נזרקת, כדי שלא תוצג הודעה על תוצאה שאינה של הרענון האחרון.
   */
  private settleResetWaiters(requestId: number, success: boolean): void {
    if (!this.listResetWaiters.length) return;
    // ממתינים של ניסיון שבוטל — נזרקים בלי הודעה, הם לא היו האחרונים.
    // אותם ניסיונות ביטלו גם את בקשת המדדים שלהם, ולכן ממתיני המדדים
    // שמחכים לתוצאה נדחים גם הם — אחרת "רענון" היה ממתין לנצח לתשובה שלא תגיע.
    const stale = this.listResetWaiters.filter((w) => w.id < requestId).length;
    this.listResetWaiters = this.listResetWaiters.filter((w) => w.id >= requestId);
    if (stale > 0) this.settleMetricsWaiters(false);
    if (requestId !== this.resetRequestId) return;
    const waiters = this.listResetWaiters;
    this.listResetWaiters = [];
    waiters.forEach((w) => w.ok(success));
  }
  /**
   * משלים את ממתיני רענון המדדים. בקשה חדשה שמגיעה בזמן שניסיון קודם בדרך
   * מבטלת אותו (switchMap), ולא תוצג הודעה על תוצאה שאינה של הרענון האחרון.
   * כל ממתין מקבל את התוצאה של הבקשה הבאה שתגיע.
   */
  private settleMetricsWaiters(success: boolean): void {
    const waiters = this.metricsRetryWaiters;
    this.metricsRetryWaiters = [];
    waiters.forEach((ok) => ok(success));
  }
  /**
   * רענון יזום: איפוס לעמוד הראשון ושליחת בקשה אחת לרשימה ולמדדים.
   * שים לב — אין כאן שדה "מפתח" כדי להפעיל את ה-effect ב-track;
   * הקריאה ל-listReq/metricsReq היא הפעולה היחידה שננקטת.
   */
  requestList(): void {
    this.loaded.set(PAGE_SIZE);
    this.listReq.next('reset');
    this.metricsReq.next();
  }
  /**
   * רענון הרשימה והמדדים אחרי שינוי במשימה (סעיף 7.3.8).
   * markViewed מופעל רק בפתיחת מסך הפרטים, ולכן markViewed כאן היה מיותר —
   * עריכת משימה אינה "צפייה" באפיון. לא נשלחת עוד בקשת /view מיותרת.
   */
  private refreshAfterChange(): void {
    this.requestList();
  }
  /**
   * סעיף 7.3.4 — כל שינוי בחיפוש, במסנן או בתצוגה מוחק את התוצאות הקודמות
   * ומחזיר את הרשימה לעמוד הראשון, כדי שלא יוצגו משימות של שאילתה קודמת
   * בזמן שהבקשה החדשה בדרך.
   */
  private resetStore(): void {
    this.store.update((s) => ({ ...s, tasks: [] }));
    this.totalCount.set(0);
    this.focusTaskId.set(null);
    this.loadError.set(false);
  }
  /**
   * רושם effect על מפתחות השאילתה. כל שינוי שלהם מפעיל בקשת reset אחת
   * (רשימה + מדדים). חובה שה-getter יקרא *רק* את שדות השאילתה —
   * אם הוא יקרא גם signal שנכתב בתוך ה-effect עצמו (כמו loaded),
   * ה-effect יפעיל את עצמו שוב וישלח בקשה כפולה בכל פעם.
   */
  private track(getter: () => unknown): void {
    effect(
      () => {
        getter();
        this.loaded.set(PAGE_SIZE);
        this.resetStore();
        this.listReq.next('reset');
        this.metricsReq.next();
      },
      { injector: this.injectorRef, allowSignalWrites: true },
    );
  }
  private buildQuery(): TaskQuery {
    const f = this.filters();
    const view = this.view();
    const focus = this.metricFocus();
    const query: TaskQuery = {
      search: this.keyword() || null,
      status: f.status.length ? f.status : null,
      priority: f.priority.length ? f.priority : null,
      sourceType: f.source.length ? f.source : null,
      state: f.state.length ? f.state.map((s) => s.toUpperCase()) : null,
      teamID: f.team.length ? f.team.map((t) => +t) : null,
      dueFrom: f.dueFrom || null,
      dueTo: f.dueTo || null,
      assignedUserID: f.worker.length
        ? f.worker
        : view === 'MY_TASKS'
          ? this.user()
            ? [this.user()!]
            : null
          : null,
      explicitAssignee: f.worker.length > 0,
      overdueOnly: view === 'OVERDUE',
      metricFocus: focus ? METRIC_FOCUS_QUERY[focus] || null : null,
      completionScope: this.period() || null,
      sortKey: String(this.sort()),
      sortDirection: this.direction(),
      skip: 0,
      take: this.loaded(),
    };

    return query;
  }

  /**
   * קטלוגים (צוותים ועובדים) — נדרשים לשמות בטבלה, לסינון ולטופס המשימה.
   * אם הטעינה נכשלה אין לה ניסיון חוזר אחר, ולכן "איפוס נתונים" קורא לה מחדש
   * כשהדגל lookupFailure דלוק.
   */
  private loadLookups(): void {
    this.api.getLookups().subscribe({
      next: (l) => {
        const teams = l.teams.map((t) => ({ id: Number(t.value), name: t.label }));
        this.teamsSignal.set(teams);
        this.peopleSignal.set(
          l.people.map((p) => ({ id: p.value, name: p.label, team: p.teamID ?? 0 })),
        );

        // #33 — הזהות והצוות מגיעים מהשרת. הצוות: השיוך הארגוני של המשתמש;
        // בהיעדרו (משתמש ללא שיוך) — הצוות הפעיל הראשון, כדי שהסינון והטופס
        // לא יישארו בלי ערך. אין כאן ערך קשיח בקוד.
        this.currentUserId.set(l.currentUserId);
        this.teamRole.set(l.currentUserTeamId ?? teams[0]?.id ?? null);
        if (this.role() === 'employee') this.user.set(l.currentUserId);

        this.lookupFailure.set(false);
      },
      error: (err) => {
        console.error('טעינת קטלוגים נכשלה', err);
        this.lookupFailure.set(true);
      },
    });
  }
  /** האם טעינת הקטלוגים נכשלה — לניסיון חוזר דרך "איפוס נתונים" */
  private readonly lookupFailure = signal(false);

  private loadComments(taskId: number): void {
    this.api.getComments(taskId).subscribe({
      next: (rows) => {
        const mapped = rows.map(commentFromDto);
        this.store.update((s) => ({
          ...s,
          comments: [...s.comments.filter((c) => c.TaskID !== taskId), ...mapped],
        }));
      },
      error: (err) => console.error('טעינת הערות נכשלה', err),
    });
  }
  private readonly historyLoadSeq = new Map<number, number>();
  private loadHistory(taskId: number): void {
    const seq = (this.historyLoadSeq.get(taskId) ?? 0) + 1;
    this.historyLoadSeq.set(taskId, seq);

    this.api.getHistory(taskId).subscribe({
      next: (rows) => {
        // ההיסטוריה מוצגת כפי שנשמרה בשרת (סעיף 7.4.7) — ללא סינון או איחוד בצד הלקוח
        const mapped = rows.map(historyFromDto);
        this.store.update((s) => {
          if (this.historyLoadSeq.get(taskId) !== seq) return s;
          return {
            ...s,
            histories: [...s.histories.filter((h) => h.TaskID !== taskId), ...mapped],
          };
        });
      },
      error: (err) => console.error('טעינת היסטוריה נכשלה', err),
    });
  }
  teamName(id: number | null): string {
    return this.teamsSignal().find((t) => t.id === Number(id))?.name ?? 'ללא צוות';
  }
  userName(id: string | null): string {
    return this.peopleSignal().find((p) => p.id === id)?.name ?? id ?? 'לא שויך';
  }
  formatNumber(n: number): string {
    return new Intl.NumberFormat('he-IL').format(n);
  }
  dateText(d: string | null): string {
    return d ? d.slice(0, 10).split('-').reverse().join('.') : '—';
  }
  dateTimeText(d: string): string {
    return new Date(d).toLocaleString('he-IL');
  }
  /** תאריך בלי שעה; מחזיר "—" כשאין ערך. נועד לשדות מועדים אופציונליים (ביטול/עדכון). */
  dateTimeTextOrDash(d: string | null): string {
    return d ? this.dateTimeText(d) : '—';
  }
  isActive(t: Task): boolean {
    return t.Status === 'OPEN' || t.Status === 'IN_PROGRESS';
  }
  deadline(t: Task): Deadline {
    if (!this.isActive(t)) return '';
    const d = daysBetween(t.DueDate, today());
    return d < 0 ? 'late' : d === 0 ? 'today' : d <= 3 ? 'soon' : '';
  }
  deadlineLabel(d: Deadline): string {
    return d ? DEADLINE_LABELS[d] : '';
  }
  detailDeadlineLabel(d: Deadline): string {
    return d ? DETAIL_DEADLINE_LABELS[d] : '';
  }
  pillClass(status: Status): string {
    switch (status) {
      case 'OPEN':
        return 'open';
      case 'IN_PROGRESS':
        return 'progress';
      case 'COMPLETED':
        return 'completed';
      default:
        return 'cancelled';
    }
  }
  priorityClass(p: Priority): string {
    return p === 'URGENT' ? 'priority-urgent' : p === 'HIGH' ? 'priority-high' : '';
  }
  /**
   * סעיף 7.1.1 — היקף הצפייה לפי תפקיד. admin = כל המשימות; manager = משימות
   * הצוות שלו; employee = המשימות שהוא העובד האחראי בהן.
   * השוואת המזהים מוגנת מפני null — כל עוד הזהות לא נטענה מהשרת אין לראות דבר.
   */
  allowed(t: Task): boolean {
    const role = this.role();
    if (role === 'admin') return true;
    if (role === 'manager') {
      const team = this.teamRole();
      return team !== null && t.TeamID === team;
    }
    const me = this.user();
    return me !== null && t.AssignedUserID === me;
  }
  canFilterByTeam(): boolean {
    return this.role() === 'admin';
  }
  teamFilterOptions(): { value: number; label: string }[] {
    const team = this.teamRole();
    return this.teamsSignal()
      .filter((t) => this.role() === 'admin' || (team !== null && t.id === team))
      .map((t) => ({ value: t.id, label: t.name }));
  }
  workerFilterOptions(): { value: string; label: string }[] {
    const teams = new Set(this.filters().team.map((t) => Number(t)));
    const ownTeam = this.teamRole();
    return this.peopleSignal()
      .filter(
        (p) =>
          (!teams.size || teams.has(p.team)) &&
          (this.role() === 'admin' || (ownTeam !== null && p.team === ownTeam)),
      )
      .map((p) => ({ value: p.id, label: p.name }));
  }
  workerOptionsForTeam(team: string): { value: string; label: string }[] {
    return this.peopleSignal()
      .filter((p) => p.team === +team)
      .map((p) => ({ value: p.id, label: p.name }));
  }
  /** האם העובד שנבחר משויך לצוות הנתון (סעיף 7.2.4) */
  private isAssignedToTeam(assigned: string, team: string): boolean {
    if (!assigned) return false;
    const person = this.peopleSignal().find((p) => p.id === assigned);
    return !!person && person.team === +team;
  }
  roleSelectOptions(): { value: Role; label: string }[] {
    return [
      { value: 'admin', label: 'תצוגת מנהל בקרה' },
      { value: 'manager', label: 'תצוגת מנהל צוות 1' },
      { value: 'employee', label: 'תצוגת עובד – ' + this.myUserName() },
    ];
  }
  periodSelectOptions(): { value: string; label: string }[] {
    return this.periods.map((p) => ({ value: p.value, label: p.label }));
  }
  statusSelectOptions(): SelectOption[] {
    return withAllOption(this.statusOptions);
  }
  prioritySelectOptions(): SelectOption[] {
    return withAllOption(this.priorityOptions);
  }
  sourceSelectOptions(): SelectOption[] {
    return withAllOption(this.sourceOptions);
  }
  stateSelectOptions(): SelectOption[] {
    return withAllOption(this.stateOptions);
  }
  teamSelectOptions(): { value: number | null; label: string }[] {
    return withAllOption(
      this.teamFilterOptions().map((t) => ({ value: String(t.value), label: t.label })),
    ) as { value: number | null; label: string }[];
  }
  workerSelectOptions(): { value: string | null; label: string }[] {
    return withAllOption(this.workerFilterOptions());
  }
  readonly allFiltered = computed(() => this.store().tasks);
  /**
   * בזמן טעינת עמוד חדש (אחרי שינוי חיפוש/מסנן/תצוגה) לא מציגים את השורות
   * הקודמות — רק את הספינר (סעיף 7.3.4). בטעינת "עוד משימות" השורות נשארות.
   */
  readonly visibleTasks = computed(() => (this.loading() ? [] : this.store().tasks));
  readonly hasMore = computed(() => !this.loading() && this.totalCount() > this.store().tasks.length);
  readonly metrics = signal<TaskMetricsDto | null>(null);
  readonly kpis = computed<Kpi[]>(() => {
    const m = this.metrics();
    return [
      { key: 'open', label: 'משימות פתוחות', n: m?.open ?? '—' },
      { key: 'progress', label: 'משימות בטיפול', n: m?.inProgress ?? '—' },
      { key: 'late', label: 'משימות באיחור', n: m?.late ?? '—' },
      { key: 'high', label: 'בעדיפות גבוהה', n: m?.highPriority ?? '—' },
      { key: 'completed', label: 'משימות שהושלמו', n: m?.completed ?? '—' },
      {
        key: 'rate',
        label: 'השלמה במועד',
        n: m?.onTimeRatePercent != null ? `${m.onTimeRatePercent}%` : '—',
      },
    ];
  });
  /**
   * החלפת תפקיד. כל תפקיד הוא ההקשר צפייה אחר, ולכן גם תקופת מדדי ההשלמה
   * מתאפסת — כדי שלא תישאר עלייה תקופה שנבחרה בתפקיד הקודם.
   * כל signal שמשתנה כאן מפעיל את ה-effect ב-track (בקשת reset אחת).
   */
  setRole(value: string): void {
    const role = value as Role;
    if (role === this.role()) return;
    this.role.set(role);
    this.resetRoleScope();
  }
  /**
   * איפוס ההקשר של צפייה אחרי החלפת תפקיד — תצוגה, מסננים, חיפוש, מיקוד מדד
   * וגם תקופת מדדי ההשלמה. נקרא גם ע"י setRole וגם ע"י "איפוס נתונים",
   * ש״בוחר מחדש״ את תפקיד ברירת המחדל גם כשהוא כבר admin.
   */
  private resetRoleScope(): void {
    this.view.set('MY_TASKS');
    this.dueFromDate.set(null);
    this.dueToDate.set(null);
    this.filters.set(EMPTY_FILTERS());
    this.keyword.set('');
    this.metricFocus.set('');
    this.period.set('');
    this.loaded.set(PAGE_SIZE);
    if (this.role() === 'employee') this.user.set(this.currentUserId());
  }
  /** שם המשתמש המחובר לפי הקטלוג; כשאין מזהה עדיין — תווית כללית. */
  readonly myUserName = computed(() => {
    const id = this.currentUserId();
    if (!id) return 'המשתמש המחובר';
    return this.peopleSignal().find((p) => p.id === id)?.name ?? id;
  });
  /**
   * סעיף 7.3.2 / 7.3.5 — החלפת תצוגה נשמרת בשרת.
   * אם השמירה נכשלה (רשת/הרשאה) — התצוגה חוזרת לערך הקודם ומוצגת הודעה,
   * כדי שהמשתמש יראה את אותה תצוגה גם בכניסה הבאה.
   */
  setView(v: View): void {
    const previous = this.view();
    if (v === previous) {
      return;
    }
    // סעיף 7.3.4 — איפוס הרשימה מיידי; הבקשה נשלחת ע"י ה-effect על view
    this.resetStore();
    this.loading.set(true);
    this.view.set(v);
    this.loaded.set(PAGE_SIZE);
    this.api.saveLastTaskView(v).subscribe({
      error: (err) => {
        console.error('שמירת התצוגה נכשלה', err);
        this.resetStore();
        this.loading.set(true);
        this.view.set(previous);
        this.loaded.set(PAGE_SIZE);
        this.notify.error('שמירת התצוגה נכשלה — נסו שוב');
      },
    });
  }

  /** טעינת התצוגה השמורה מהשרת בכניסה לעמוד. */
  private loadLastTaskView(): void {
    this.api.getLastTaskView().subscribe({
      next: (res) => {
        const view = res?.view as View;
        if (view && view !== this.view()) {
          this.view.set(view);
          this.loaded.set(PAGE_SIZE);
        }
      },
      error: (err) => console.error('טעינת התצוגה השמורה נכשלה', err),
    });
  }
  onSearch(value: string): void {
    this.keyword.set(value);
    this.loaded.set(PAGE_SIZE);
  }
  isOptionChecked(item: unknown, values: readonly string[]): boolean {
    if (this.isAllItem(item)) {
      return values.length === 0;
    }
    const value = this.optionValueOf(item);
    return value !== null && values.includes(value);
  }
  private optionValueOf(item: unknown): string | null {
    const value =
      item !== null && typeof item === 'object'
        ? (item as { value?: unknown }).value
        : item;
    return value == null || value === '' ? null : String(value);
  }
  isAllItem(item: unknown): boolean {
    if (item === null || item === undefined) {
      return true;
    }
    if (typeof item !== 'object') {
      return !item;
    }
    const value = (item as { value?: unknown }).value;
    return value == null || value === '';
  }
  /**
   * שינוי במסנן רב-ערכי. בחירת הפריט "הכל" (ערך ריק) מנקה את שאר הבחירות בשדה —
   * זו התנהגות של בחירה מוחלטת ולא תוספת לערכים הקיימים.
   */
  onMultiOptionChange(key: MultiFilterKey, value: unknown): void {
    const raw = Array.isArray(value) ? value : [value];
    const values = raw.map((v) =>
      v !== null && typeof v === 'object' ? (v as { value?: unknown }).value : v,
    );
    // "הכל" נבחר — מאפסים את כל הערכים בשדה הזה.
    if (values.some((v) => v == null || v === '')) {
      this.setMultiFilter(key, []);
      return;
    }
    const list = values.filter(
      (v): v is string => typeof v === 'string' && v !== '',
    );
    this.setMultiFilter(key, list);
  }
  setMultiFilter(key: MultiFilterKey, value: readonly (string | null)[] | null): void {
    const list = Array.isArray(value)
      ? value.filter((v): v is string => typeof v === 'string' && v !== '')
      : [];
    this.filters.update((f) => ({ ...f, [key]: list }));
    this.loaded.set(PAGE_SIZE);
  }
  sizePanelOverlay(): void {
    const doc: Document = this.elRef.nativeElement.ownerDocument;
    const overlays = doc.querySelectorAll<HTMLElement>('.tasks-dd');
    overlays.forEach((panel) => {
      const wrapper: HTMLElement =
        (panel.closest('.p-connected-overlay') as HTMLElement | null) ?? panel;
      const width = Math.max(
        Math.round(wrapper.getBoundingClientRect().width),
        MIN_DROPDOWN_WIDTH,
      );
      const targets: HTMLElement[] = [wrapper, panel];
      targets.forEach((el) => {
        el.style.width = width + 'px';
        el.style.minWidth = width + 'px';
        el.style.maxWidth = width + 'px';
      });
    });
  }
  /** תצוגת הבחירה במסנן רב-ערכי — רשימה ריקה מציגה "הכל". */
  multiLabel(
    values: readonly string[] | readonly number[],
    options: readonly { value: unknown; label: string }[],
  ): string {
    if (!values.length) {
      return 'הכל';
    }
    return values
      .map((v) => options.find((o) => String(o.value) === String(v))?.label ?? String(v))
      .join(', ');
  }
  filterSummary(values: readonly string[], labels: Record<string, string>): string {
    if (!values.length) {
      return 'הכל';
    }
    return values.map((v) => labels[v] ?? v).join(', ');
  }
  /** מסננים בעלי ערך יחיד — טווח תאריך יעד בלבד. */
  setFilter(key: 'dueFrom' | 'dueTo', value: string | null): void {
    this.filters.update((f) => ({ ...f, [key]: value == null ? '' : String(value) }));
    this.loaded.set(PAGE_SIZE);
  }
  /**
   * בחירת תאריך בלוח של PrimeNG. הערך מגיע כאובייקט Date;
   * הפילטר עצמו נשמר כמחרוזת ISO (yyyy-mm-dd) כפי שהוא נשלח לשרת.
   */
  onDateFilterChange(key: 'dueFrom' | 'dueTo', value: Date | null): void {
    const iso = value instanceof Date ? this.toIso(value) : '';
    (key === 'dueFrom' ? this.dueFromDate : this.dueToDate).set(value instanceof Date ? value : null);
    this.setFilter(key, iso || null);
  }
  /** המרת תאריך מקומי למחרוזת yyyy-mm-dd בלי להזיז את היום לפי אזור זמן */
  private toIso(value: Date): string {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  /**
   * סעיף 7.3.4 — "ניקוי מסננים" מאפס את החיפוש, כל המסננים וגם את הסינון
   * לפי מדד (metricFocus), כדי שלא יישארו משימות מסוננות לפי המדד.
   */
  clearFilters(): void {
    // איפוס מיידי של הרשימה לפני שינוי metricFocus — כמו ב-toggleMetric
    this.resetStore();
    this.dueFromDate.set(null);
    this.dueToDate.set(null);
    this.loading.set(true);
    this.keyword.set('');
    this.filters.set(EMPTY_FILTERS());
    this.metricFocus.set('');
    this.loaded.set(PAGE_SIZE);
  }
  toggleMetric(key: MetricKey): void {
    const next = this.metricFocus() === key ? '' : key;
    // סעיף 7.3.4 — איפוס הרשימה מיידי; הבקשה נשלחת ע"י ה-effect על metricFocus
    this.resetStore();
    this.loading.set(true);
    this.metricFocus.set(next);
  }

  setSort(key: keyof Task): void {
    if (this.sort() === key) {
      this.direction.set(this.direction() === 'asc' ? 'desc' : 'asc');
    } else {
      this.sort.set(key);
      this.direction.set('asc');
    }
    this.loaded.set(PAGE_SIZE);
  }
  loadMore(): void {
    if (this.loadingMore() || this.loading() || !this.hasMore()) return;
    this.listReq.next('append');
  }
  retryLoad(): void {
    this.loadError.set(false);
    this.requestList();
  }
  /** סעיף 7.3.8 — ניסיון חוזר לטעינת המדדים בלבד, בלי לפגוע ברשימה. */
  retryMetrics(): void {
    this.metricsError.set(false);
    this.metricsRetryWaiters.push((success) => {
      if (success) this.notify.success('המדדים נטענו מחדש');
    });
    this.metricsReq.next();
  }
  /**
   * סעיף 7.3.8 — "רענון" מרענן את הרשימה ואת המדדים יחד, ושומר על התצוגה,
   * החיפוש והמסננים הפעילים. כל צד נבדק בנפרד: כשל באחד אינו מונע את השני,
   * וההודעה למשתמש נקבעת לפי שתי התוצאות.
   * הניסיונות הנוכחיים נרשמים בממתינים ומפנים את מקומם לניסיון חדש
   * בזמן שהקודם עוד בדרך (switchMap מבטל אותו).
   */
  refresh(): void {
    let listResult: boolean | null = null;
    let metricsResult: boolean | null = null;
    const report = (): void => {
      if (listResult === null || metricsResult === null) return;
      if (listResult && metricsResult) {
        this.notify.success('הנתונים רועננו מהשרת');
      } else if (!listResult && !metricsResult) {
        this.notify.error('רענון הנתונים נכשל — נסו שוב');
      } else if (listResult) {
        this.notify.warn('רשימת המשימות רועננה, אך טעינת מדדי הסיכום נכשלה');
      } else {
        this.notify.warn('מדדי הסיכום רועננו, אך טעינת רשימת המשימות נכשלה');
      }
    };
    const id = ++this.resetRequestId;
    this.listResetWaiters.push({
      id,
      ok: (success) => {
        listResult = success;
        report();
      },
    });
    this.metricsRetryWaiters.push((success) => {
      metricsResult = success;
      report();
    });
    this.requestList();
  }
  resetDemo(): void {
    // "איפוס נתונים" חוזר לתפקיד ברירת המחדל ומאפס את כל ההקשר — גם כשהתפקיד
    // כבר admin, ולכן resetRoleScope נקרא ישירות ולא דרך setRole (שמחזיר מיד
    // כשהתפקיד לא משתנה). אין קריאה ל-requestList(): שינויי ה-signals כאן
    // מפעילים את ה-effect ב-track, שמספיק לבקשת reset אחת.
    this.role.set('admin');
    this.resetRoleScope();
    this.setView('ALL');
    this.closeModal();
    // קטלוגים — ניסיון חוזר אם הטעינה נכשלה בעלייה למסך (סעיף 31)
    if (this.lookupFailure()) this.loadLookups();
    this.notify.success('הנתונים נטענו מחדש');
  }
  /** צילום מצב הטופס — העתקה שדה-שדה, כדי ששינוי בטופס לא ישנה את הצילום. */
  private takeFormSnapshot(): void {
    this.formSnapshot.set(this.form() ? { ...this.form()! } : null);
  }
  /**
   * האם קיימים שינויים שלא נשמרו (סעיפים 7.2.4 / 7.4.4 — בקשת אישור לפני יציאה).
   * השוואה מפורשת של שדות FormModel: יציב, לא תלוי בסדר מפתחות או בסוגי
   * ערכים עתידיים, ולא מחזיר "שינויים" מדומים.
   */
  private hasUnsavedChanges(mode: 'edit' | 'detail' = 'edit'): boolean {
    if (mode === 'detail') {
      // בתצוגה אין טופס — רק טיוטת הערה חוסמת סגירה
      return this.commentsDraft().trim().length > 0;
    }
    const f = this.form();
    const base = this.formSnapshot();
    if (!f) return false;
    if (!base) return true;
    return (
      f.title !== base.title ||
      f.description !== base.description ||
      f.team !== base.team ||
      f.assigned !== base.assigned ||
      f.priority !== base.priority ||
      f.due !== base.due
    );
  }
  /** חזרה ממצב עריכה לתצוגה — בלי לצאת ממסך הפרטים (סעיף 7.4.4) */
  private exitEdit(): void {
    this.form.set(null);
    this.formSnapshot.set(null);
    this.formErrors.set({});
    this.editingId.set(null);
    this.editMode.set(false);
  }
  /**
   * סגירת מסך הפרטים. במצב עריכה — קודם יוצאים מהעריכה (עם אישור אם יש שינויים),
   * ורק אחר כך סוגרים. כך "חזרה לרשימה" ו"ביטול" מתנהגים לפי האפיון, בלי קשר למצב.
   */
  private discardForm(): void {
    this.exitEdit();
    this.modalTitle.set(null);
    this.detailId.set(null);
    this.detailTab.set('info');
  }
  closeModal(): void {
    const mode: 'edit' | 'detail' = this.form() ? 'edit' : 'detail';
    if (!this.hasUnsavedChanges(mode)) {
      this.discardForm();
      this.commentsDraft.set('');
      this.backToList();
      return;
    }
    this.confirmDiscard('close');
  }
  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.closeModal();
  }
  /** סעיף 7.4.4 — "ביטול" מחזיר למצב צפייה; עם שינויים שלא נשמרו — מבקש אישור */
  cancelForm(): void {
    if (!this.hasUnsavedChanges('edit')) {
      this.exitEdit();
      return;
    }
    this.confirmDiscard('cancel');
  }
  /**
   * אישור נטישת שינויים.
   * cancel — חזרה למצב צפייה בתוך מסך הפרטים;
   * close  — יציאה מהמסך כולו לרשימה.
   */
  private confirmDiscard(action: 'cancel' | 'close'): void {
    this.confirmationService.confirm({
      header: 'ביטול השינויים',
      message:
        action === 'close'
          ? 'ביצעת שינויים בפרטי המשימה. האם לבטל את השינויים ולחזור לרשימה?'
          : 'ביצעת שינויים בפרטי המשימה. האם לבטל את השינויים ולחזור למצב צפייה?',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'כן, בטל',
      rejectLabel: 'המשך בעריכה',
      acceptButtonStyleClass: 'dm-confirm__accept',
      rejectButtonStyleClass: 'dm-confirm__reject',
      dismissableMask: true,
      accept: () => {
        if (action === 'close') {
          this.discardForm();
          this.commentsDraft.set('');
        } else {
          this.exitEdit();
        }
      },
    });
  }
  /** פתיחת חלון יצירת משימה — אותה קומפוננטה כמו בכרטיס הפירוט */
  openCreate(): void {
    this.showCreateTask.set(true);
  }

  onTaskCreated(created?: TaskDto): void {
    this.showCreateTask.set(false);
    // רענון שקט — ההודעה על ההצלחה כבר מוצגת, ולא צריך הודעת "הנתונים רועננו"
    this.requestList();
    // ההורה מעביר את TaskDto המלא של המשימה שנוצרה
    if (!created) return;
    // סעיף 7.2.6 — מוודאים שהמשימה החדשה אכן מופיעה ברשימה שמוצגת למשתמש
    this.verifyTaskVisible(created);
  }

  /** המשימה נוצרה אך אינה בתוצאות הסינון/התצוגה הנוכחיות */
  readonly createdOutsideList = signal<Task | null>(null);

  /**
   * סעיף 7.2.6 — בדיקה שהמשימה החדשה נכנסה לעמוד שנטען.
   * השרת מחזיר את מיקומה ברשימה המסוננת; אם המשימה אינה עוברת את הסינון
   * או שהמיקום שלה מעבר לעמוד שנטען — מוצגת הודעה עם דרך להגיע אליה.
   */
  private verifyTaskVisible(created: TaskDto): void {
    const query = this.buildQuery();
    this.api.findPosition(created.taskID, query).subscribe({
      next: ({ position }) => {
        if (position === null) {
          this.createdOutsideList.set(fromDto(created));
          return;
        }
        if (position < this.loaded()) {
          // בתוך העמוד שנטען — אין מה להתריע (הרשימה כבר רועננה)
          this.createdOutsideList.set(null);
          return;
        }
        // בתוצאות אך מעבר לעמוד הנוכחי: טוענים עד אליה ומסמנים אותה למיקוד
        this.loaded.set(position + 1);
        this.focusTaskId.set(created.taskID);
        this.notify.info('המשימה נוצרה — מוצגת ברשימה');
      },
      error: (err) => {
        // הבדיקה עצמה נכשלה — לא מפריעים למשתמש, הרשימה כבר רועננה
        console.error('בדיקת הצגת המשימה החדשה נכשלה', err);
      },
    });
  }

  /** המשימה שצריכה להיות מודגשת אחרי שהוספה לתצוגה */
  readonly focusTaskId = signal<number | null>(null);

  /** סגירת ההודעה "נוצרה אך אינה מוצגת" */
  dismissCreatedNotice(): void {
    this.createdOutsideList.set(null);
  }

  /** איפוס הסינון והתצוגה עד שהמשימה החדשה נראית — ומעבר לפרטיה */
  resetFiltersToTask(): void {
    const t = this.createdOutsideList();
    if (!t) return;
    // clearFilters כבר מאפס תקופה, מסננים, חיפוש ומיקוד מדד, ומפעיל את ה-effect
    this.createdOutsideList.set(null);
    this.clearFilters();
    this.setView('ALL');
    this.loaded.set(PAGE_SIZE);
    this.focusTaskId.set(t.TaskID);
    this.openDetails(t.TaskID);
  }
  /**
   * סעיף 7.4.4 — "עריכה" משנה את השדות בתוך מסך הפרטים עצמו,
   * ולא פותחת דיאלוג נפרד: הכותרת והלשוניות נשארות במקומן, ורק אזור "פרטי משימה" מוחלף בטופס.
   */
  readonly editMode = signal(false);

  /** האם אפשר להיכנס לעריכה: יש הרשאה, והמשימה אינה סגורה (COMPLETED/CANCELLED) */
  canEdit(t: Task): boolean {
    return this.allowed(t) && this.isActive(t);
  }

  openEdit(id: number): void {
    const t = this.store().tasks.find((x) => x.TaskID === id);
    if (!t || !this.canEdit(t)) {
      this.notify.warn('עריכה אינה זמינה במצב זה');
      return;
    }
    if (this.detailId() !== id) {
      this.detailId.set(id);
      this.syncRouteToTask(id);
    }
    this.statusMenuOpen.set(false);
    this.editingId.set(id);
    this.formErrors.set({});
    this.form.set({
      title: t.TaskTitle,
      description: t.TaskDescription,
      team: String(t.TeamID),
      assigned: t.AssignedUserID ?? '',
      priority: t.Priority,
      due: t.DueDate,
    });
    this.takeFormSnapshot();
    this.editMode.set(true);
  }
  updateForm<K extends keyof FormModel>(key: K, value: FormModel[K]): void {
    this.form.update((f) => (f ? { ...f, [key]: value } : f));
    const errors = this.formErrors();
    if (errors[key]) {
      this.formErrors.update((e) => {
        const next = { ...e };
        delete next[key];
        return next;
      });
    }
  }
  onFormTeamChange(team: string | number): void {
    const value = String(team);
    // סעיף 7.2.4 — מאפסים את העובד האחראי רק אם אינו משויך לצוות החדש
    const keepsAssigned = this.isAssignedToTeam(this.form()?.assigned ?? '', value);
    this.form.update((f) =>
      f ? { ...f, team: value, assigned: keepsAssigned ? f.assigned : '' } : f,
    );
    this.formErrors.update((e) => {
      const next = { ...e };
      delete next.team;
      delete next.assigned;
      return next;
    });
  }
  get editingTask(): Task | null {
    const id = this.editingId();
    return id ? this.store().tasks.find((x) => x.TaskID === id) ?? null : null;
  }

  /**
   * סעיף 7.2.3 — שדות המקור של המשימה הנערכת, לתצוגה בלבד.
   * השרת אינו מקבל שדות מקור ב-Update, ולכן אין להם עורך בטופס.
   */
  readonly editSourceView = computed<TaskSourceView | null>(() => {
    const t = this.editingTask;
    if (!t) return null;
    // מודל המשימה מאחסן את השדות בשמות PascalCase — ממפים אותם לתצוגה
    return sourceViewOf({
      sourceType: t.SourceType,
      sourceSystemCode: t.SourceSystemCode,
      sourceEntityType: t.SourceEntityType,
      sourceEntityID: t.SourceEntityID,
      sourceURL: t.SourceURL,
      metricID: t.MetricID,
    });
  });

  readonly sourceTypeLabel = sourceTypeLabel;
  readonly metricLabel = metricLabel;

  /**
   * בדיקת כל שדות הטופס — אותה לוגיקה כמו בשרת (TasksController.Create),
   * כדי שהמשתמש יראה מה לא תקין מתחת לשדה עצמו, בלי המתנה לתשובת השרת.
   * @returns true אם כל השדות תקינים
   */
  private validateTaskForm(f: FormModel): boolean {
    const errors: FormErrors = {};
    const title = f.title.trim();
    const team = +f.team;
    const assigned = f.assigned;
    const due = f.due;
    if (!title) {
      errors.title = 'נושא המשימה הוא שדה חובה';
    } else if (title.length > MAX_TITLE) {
      errors.title = `נושא המשימה ארוך מדי (עד ${MAX_TITLE} תווים)`;
    }
    if (f.description.trim().length > MAX_DESCRIPTION) {
      errors.description = `תיאור המשימה ארוך מדי (עד ${MAX_DESCRIPTION} תווים)`;
    }
    if (!f.team || Number.isNaN(team)) {
      errors.team = 'יש לבחור צוות מטפל';
    }
    if (assigned) {
      const person = this.peopleSignal().find((p) => p.id === assigned);
      if (!person || person.team !== team) {
        errors.assigned = 'העובד שנבחר אינו משויך לצוות שנבחר';
      }
    }
    if (!f.priority) {
      errors.priority = 'יש לבחור עדיפות';
    }
    if (!due) {
      errors.due = 'תאריך יעד הוא שדה חובה';
    } else if (due < today()) {
      errors.due = 'תאריך יעד לא יכול להיות מוקדם מהיום';
    }
    this.formErrors.set(errors);
    return Object.keys(errors).length === 0;
  }
  saveTaskForm(): void {
    if (this.working()) return;
    const f = this.form();
    const id = this.editingId();
    if (!f) return;
    const title = f.title.trim();
    const description = f.description.trim();
    const team = +f.team;
    const assigned = f.assigned || null;
    const due = f.due;
    if (!this.validateTaskForm(f)) return;
    if (!id) {
      // הספינר מוצג כל עוד הבקשה בדרך, ונכבה עם תשובת השרת —
      // ההודעה "המשימה נוצרה בהצלחה" נשלחת מיד לאחר מכן.
      this.working.set(true);
      this.creating.set(true);
      this.api
        .create({
          taskTitle: title,
          taskDescription: description || null,
          teamID: team,
          assignedUserID: assigned,
          priority: f.priority,
          dueDate: due,
        })
        .subscribe({
          next: (created) => {
            this.refreshAfterChange();
            const mapped = fromDto(created);
            this.finishCreate(() => {
              this.formSnapshot.set(null);
              this.form.set(null);
              this.formErrors.set({});
              this.openDetails(mapped.TaskID);
              this.notify.success('המשימה נוצרה בהצלחה');
            });
          },
          error: (err) => {
            this.finishCreate(() => {
              console.error('יצירה נכשלה', err);
              this.notify.errorFromServer(err, 'יצירת המשימה נכשלה');
            });
          },
        });
      return;
    }
    const current = this.store().tasks.find((x) => x.TaskID === id);
    if (!current || !this.allowed(current)) {
      this.notify.warn('אין הרשאה לעריכת המשימה');
      return;
    }
    if (!this.isActive(current)) {
      this.notify.warn('יש לפתוח את המשימה מחדש לפני עריכה');
      return;
    }
    this.working.set(true);
    this.api
      .update(id, {
        taskTitle: title,
        taskDescription: description,
        teamID: team,
        assignedUserID: assigned,
        priority: f.priority,
        dueDate: due,
        rowVersion: current.RowVersion,
      })
      .subscribe({
        next: () => {
          this.refreshAfterChange();
          // הרשימה מתרעננת ברקע; את התצוגה מרעננים מהתשובה העדכנית של השרת,
          // בלי לחכות לרענון הרשימה (סעיף 7.4.4 — "לאחר שמירה מוצלחת יוצגו הערכים המעודכנים")
          this.reloadDetailFromServer(id);
          this.working.set(false);
          this.exitEdit();
          this.loadHistory(id);
          this.notify.success('פרטי המשימה עודכנו');
        },
        error: (err) => {
          this.working.set(false);
          console.error('עדכון נכשל', err);
          if (this.isConcurrencyConflict(err)) {
            // עדכון מקבילי (409): מרעננים את הנתונים ומציגים את נוסח האפיון,
            // כדי שהמשתמש יראה את הגרסה העדכנית ויוכל לנסות שוב.
            this.refreshAfterChange();
            this.notify.warn(CONCURRENCY_MESSAGE);
            return;
          }
          this.notify.errorFromServer(err, 'עדכון המשימה נכשל');
        },
      });
  }
  private isConcurrencyConflict(err: unknown): boolean {
    return err instanceof HttpErrorResponse && err.status === 409;
  }
  /** יצירה הסתיימה (הצלחה או כשל) — מכבים את הספינר ומריצים את המשך הזרימה. */
  private finishCreate(done: () => void): void {
    this.creating.set(false);
    this.working.set(false);
    done();
  }
  /**
   * סעיף 7.3.6 — לחיצה על שורת המשימה בכל תא שהוא פותחת את מסך הפרטים.
   * לחיצות שהגיעו מתוך אלמנט אינטראקטיבי (כפתור "לפרטים", קישור הכותרת)
   * מטופלות ע"י אותו אלמנט — לא פותחים את הפרטים פעמיים.
   */
  onRowClick(event: Event, id: number): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [data-no-row-click]')) {
      return;
    }
    // מקש הרווח גולל את הדף כברירת מחדל — מונעים זאת כשהשורה לחיצה
    if (event instanceof KeyboardEvent) event.preventDefault();
    this.openDetails(id);
  }
  openDetails(id: number, tab = 'info'): void {
    const t = this.store().tasks.find((x) => x.TaskID === id);
    if (!t) {
      this.loadDetailsFromServer(id, tab);
      return;
    }
    if (!this.allowed(t)) {
      this.notify.warn('אין הרשאה לצפייה במשימה');
      this.clearRouteTaskId();
      return;
    }
    this.detailId.set(id);
    this.detailTab.set(tab);
    this.statusMenuOpen.set(false);
    this.exitEdit();
    this.modalTitle.set(`משימה #${id} – ${t.TaskTitle}`);
    this.syncRouteToTask(id);
    this.loadComments(id);
    if (tab === 'comments') {
      this.commentsDraft.set('');
    }
    this.loadHistory(id);
    this.markViewed(id);
  }
  /**
   * רענון שקט של המשימה מהשרת אחרי שמירה — מעדכן את הרשומה המקומית
   * (כולל RowVersion חדש לעריכה הבאה), בלי לפתוח מחדש את מסך הפרטים.
   */
  private reloadDetailFromServer(id: number): void {
    this.api.getById(id).subscribe({
      next: (dto) => {
        const fresh = fromDto(dto);
        this.store.update((s) => ({
          ...s,
          tasks: s.tasks.map((x) => (x.TaskID === id ? fresh : x)),
        }));
        if (this.detailId() === id) {
          this.modalTitle.set(`משימה #${id} – ${fresh.TaskTitle}`);
        }
      },
      error: (err) => console.error('רענון פרטי המשימה נכשל', err),
    });
  }

  private loadDetailsFromServer(id: number, tab: string): void {
    this.api.getById(id).subscribe({
      next: (dto) => {
        const task = fromDto(dto);
        this.store.update((s) => ({
          ...s,
          tasks: s.tasks.some((x) => x.TaskID === id)
            ? s.tasks
            : [...s.tasks, task],
        }));
        this.openDetails(id, tab);
        // המשימה מהכתובת לא הייתה ברשימה — משלימים אותה בעמוד הבא ("עוד משימות")
        if (this.hasMore() && !this.loadingMore()) this.listReq.next('append');
      },
      error: (err) => {
        console.error('טעינת המשימה נכשלה', err);
        this.notify.warn('לא ניתן לטעון את המשימה, ייתכן שאין הרשאה לצפייה בה');
        this.clearRouteTaskId();
      },
    });
  }

  // ---------- כניסה בקישור ישיר (/tasks/ID) ושמירת מצב החזרה לרשימה ----------

  /**
   * מאזין לשינויי מזהה המשימה בכתובת (קישור ישיר, כפתור אחורה/קדימה).
   * המנוי על ה-Router חיוני: הניווט בתוך אותו רכיב לא מחדש את המנוי על ActivatedRoute.
   */
  private wireRouteTaskId(): void {
    const sync = () => {
      this.routeTaskId.set(this.readTaskIdFromRoute());
      if (this.routeTaskId() === null) this.routeIdPending = null;
      this.applyRouteTaskId();
    };
    this.routeTaskId.set(this.readTaskIdFromRoute());
    sync();
    this.router.events
      .pipe(filter((e) => e instanceof NavigationEnd), takeUntil(this.destroy$))
      .subscribe(() => {
        const id = this.readTaskIdFromRoute();
        // חזרה מהכתובת (אחורה בדפדפן / חזרה לרשימה) סוגרת את חלון הפרטים
        if (id === null && this.detailId() !== null) {
          this.closeDetailSafely();
          return;
        }
        // ניווט למשימה אחרת כשהחלון סגור — פותח אותה
        sync();
      });
  }

  /** סגירת פרטי המשימה מניווט — שומר על טיוטת הערה או על שינויים בטופס */
  private closeDetailSafely(): void {
    const mode: 'edit' | 'detail' = this.form() ? 'edit' : 'detail';
    if (!this.hasUnsavedChanges(mode)) {
      this.discardForm();
      this.commentsDraft.set('');
      this.restoreScroll();
      return;
    }
    this.confirmDiscard('close');
  }

  private readTaskIdFromRoute(): number | null {
    const segments = this.router.parseUrl(this.router.url).root.children['primary']?.segments ?? [];
    const seg = segments.length > 1 && segments[0].path === 'tasks' ? segments[1].path : null;
    const id = seg ? Number(decodeURIComponent(seg)) : NaN;
    return Number.isInteger(id) && id > 0 ? id : null;
  }

  /** פותח את המשימה מהכתובת — רק אחרי שהרשימה מוכנה, כדי לא ליצור בקשה כפולה */
  private applyRouteTaskId(): void {
    const id = this.routeTaskId();
    if (id === null) return;
    if (!this.listReady) {
      this.routeIdPending = id;
      return;
    }
    if (this.detailId() === id) return;
    this.routeIdPending = null;
    this.openDetails(id);
  }

  private onListResetLoaded(): void {
    this.listReady = true;
    const pending = this.routeIdPending;
    if (pending !== null) {
      this.routeTaskId.set(pending);
      this.applyRouteTaskId();
    }
    if (this.restoreScrollPending) {
      this.restoreScrollPending = false;
      this.restoreListScroll();
    }
  }

  /** בזמן פתיחת פרטי משימה לא נרשם "כניסה חדשה" — כדי שהחזרה תשחזר את אותו מקום */
  private saveListScroll(): void {
    if (this.listWindowY > 0 || this.listScrollTop > 0) return;
    const doc: Document = this.elRef.nativeElement.ownerDocument;
    const scrollers: HTMLElement[] = [
      ...Array.from(doc.querySelectorAll<HTMLElement>('.page-contect')),
      (doc.scrollingElement as HTMLElement | null) ?? doc.documentElement,
    ];
    const main = scrollers.reduce<HTMLElement | null>(
      (best, cur) => (!best || cur.scrollTop > best.scrollTop ? cur : best),
      null,
    );
    this.listScrollTop = main ? main.scrollTop : 0;
    this.listWindowY = window.scrollY || 0;
  }

  /** שחזור מיקום הגלילה רק כשאנו באמת ברשימה (ולא אחרי מעבר למשימה אחרת) */
  private restoreScroll(): void {
    if (this.detailId() !== null || this.readTaskIdFromRoute() !== null) return;
    this.restoreListScroll();
  }

  private restoreListScroll(): void {
    const top = this.listScrollTop;
    const winY = this.listWindowY;
    // פריים אחד להמתין לרינדור הרשימה (שורות/ספינר), ואז שחזור
    requestAnimationFrame(() => {
      const host = this.elRef.nativeElement;
      if (!host.isConnected) return;
      const scroller = host.closest('.page-contect') as HTMLElement | null;
      if (scroller) scroller.scrollTop = top;
      else window.scrollTo({ top: winY, behavior: 'instant' as ScrollBehavior });
    });
  }

  /** הכתובת מסונכרנת לפרטי המשימה — "חזרה" בדפדפן סוגרת את החלון */
  private syncRouteToTask(id: number): void {
    this.saveListScroll();
    this.routeTaskId.set(id);
    this.routeIdPending = null;
    const current = this.readTaskIdFromRoute();
    if (current === id) return;
    this.router.navigate(['/tasks', id], { replaceUrl: false, queryParamsHandling: 'preserve' });
  }

  private backToList(): void {
    this.restoreScrollPending = true;
    // ניקוי היסטוריית הכתובת קודם, כדי שהמאזין לא יפתח את המשימה מחדש
    this.routeTaskId.set(null);
    this.routeIdPending = null;
    if (this.readTaskIdFromRoute() !== null) {
      this.router.navigate(['/tasks'], { queryParamsHandling: 'preserve' });
      return;
    }
    this.restoreScroll();
  }

  private clearRouteTaskId(): void {
    this.routeTaskId.set(null);
    this.routeIdPending = null;
    if (this.readTaskIdFromRoute() !== null) {
      this.router.navigate(['/tasks'], { replaceUrl: true, queryParamsHandling: 'preserve' });
    }
  }
  /**
   * סימון מועד הצפייה בשרת (CTRL_TaskViews). אינו תלוי עוד ב-IsNewForMe —
   * השדה הוסר מהמודל ומהתצוגה כי אינו מופיע באפיון סעיף 7 (#35);
   * מועד הצפייה נשמר בלי קשר לכך אם המשימה "חדשה" עבור המשתמש.
   */
  private markViewed(id: number): void {
    this.api.markViewed(id).subscribe({
      error: (err) => console.error('סימון הצפייה נכשל', err),
    });
  }
  get detailTask(): Task | null {
    const id = this.detailId();
    return id ? this.store().tasks.find((x) => x.TaskID === id) ?? null : null;
  }
  detailTabs(t: Task): DetailTab[] {
    return [
      { key: 'info', label: 'פרטי משימה' },
      {
        key: 'comments',
        label: `הערות (${this.store().comments.filter((c) => c.TaskID === t.TaskID).length})`,
      },
      { key: 'history', label: 'היסטוריית שינויים' },
    ];
  }
  /**
   * סעיף 7.4.5 — רק המעברים המותרים מהסטטוס הנוכחי מוצגים בתפריט "שינוי סטטוס".
   * משימה שהושלמה/בוטלה מציגה מעבר יחיד — "פתיחה מחדש".
   */
  detailTransitions(t: Task): StatusTransition[] {
    return TRANSITIONS[t.Status].map((s) => ({
      status: s,
      label: s === 'OPEN' && t.Status !== 'OPEN' ? 'פתיחה מחדש' : STATUS_LABELS[s],
      primary: s === 'CANCELLED',
    }));
  }
  canChangeStatus(t: Task): boolean {
    return this.allowed(t) && this.isActive(t);
  }
  toggleStatusMenu(): void {
    this.statusMenuOpen.update((open) => !open);
  }
  closeStatusMenu(): void {
    this.statusMenuOpen.set(false);
  }
  /** בחירת סטטוס מהתפריט — סוגר אותו לפני שליחת הבקשה */
  pickStatus(id: number, status: Status): void {
    this.statusMenuOpen.set(false);
    // ביטול משימה הוא פעולה בלתי הפיכה מבחינת המשתמש — מבקשים אישור לפני הביצוע.
    // האפיון (7.3.10 / 7.4.5) אינו מחייב אישור; זו שכבת הגנה נוספת בצד הלקוח בלבד.
    if (status === 'CANCELLED') {
      this.confirmCancel(id);
      return;
    }
    this.changeStatus(id, status);
  }
  /** אישור לפני ביטול משימה */
  private confirmCancel(id: number): void {
    const t = this.store().tasks.find((x) => x.TaskID === id);
    if (!t) return;
    this.confirmationService.confirm({
      header: 'ביטול המשימה',
      message: `האם לבטל את המשימה "${t.TaskTitle}"? המשימה תיסגר בסטטוס "בוטלה", וניתן יהיה לפותחה מחדש רק דרך "פתיחה מחדש".`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'כן, בטל את המשימה',
      rejectLabel: 'חזרה',
      acceptButtonStyleClass: 'dm-confirm__accept',
      rejectButtonStyleClass: 'dm-confirm__reject',
      dismissableMask: true,
      accept: () => this.changeStatus(id, 'CANCELLED'),
    });
  }
  /** תפריט פתוח נסגר ב-Escape (החלון עצמו גם עלול להיסגר — לא נוגעים בכך) */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeStatusMenu();
  }
  /** לחיצה מחוץ לתפריט סוגרת אותו; לחיצה על הכפתור עצמו מטופלת ע"י הכפתור */
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.statusMenuOpen()) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('.status-menu-anchor')) return;
    this.closeStatusMenu();
  }
  detailHistory(t: Task): HistoryEntry[] {
    return this.store()
      .histories.filter((x) => x.TaskID === t.TaskID)
      .slice()
      .sort((a, b) => b.ChangedDate.localeCompare(a.ChangedDate) || b.HistoryID - a.HistoryID);
  }
  detailComments(t: Task): CommentEntry[] {
    return this.store()
      .comments.filter((x) => x.TaskID === t.TaskID)
      .slice()
      .sort((a, b) => b.CreatedDate.localeCompare(a.CreatedDate) || b.CommentID - a.CommentID);
  }
  addComment(t: Task): void {
    const value = this.commentsDraft().trim();
    if (!value) {
      this.notify.warn('יש להזין תוכן הערה');
      return;
    }
    this.api.addComment(t.TaskID, value).subscribe({
      next: (row) => {
        const mapped = commentFromDto(row);
        this.store.update((s) => ({
          ...s,
          comments: [...s.comments, mapped],
        }));
        this.commentsDraft.set('');
        this.refreshAfterChange();
        this.notify.success('ההערה נוספה');
      },
      error: (err) => {
        console.error('הוספת הערה נכשלה', err);
        this.notify.errorFromServer(err, 'הוספת ההערה נכשלה');
      },
    });
  }
  sourceUrlOf(t: Task): string | null {
    const raw = t.SourceURL?.trim();
    if (!raw) return null;
    try {
      const url = new URL(raw);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
    } catch {
      return null;
    }
  }
  openSource(t: Task): void {
    const url = this.sourceUrlOf(t);
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  }
  changeStatus(id: number, status: Status): void {
    const t = this.store().tasks.find((x) => x.TaskID === id);
    if (!t) return;
    if (!this.allowed(t) || !TRANSITIONS[t.Status].includes(status)) {
      this.notify.warn('מעבר הסטטוס אינו מורשה');
      return;
    }
    this.api.changeStatus(id, status, t.RowVersion).subscribe({
      next: (updated) => {
        this.refreshAfterChange();
        this.loadHistory(id);
        if (this.detailId() === id) {
          this.modalTitle.set(`משימה #${id} – ${updated.taskTitle}`);
        }
        this.notify.success(`הסטטוס עודכן ל${STATUS_LABELS[status]}`);
      },
      error: (err) => {
        console.error('שינוי סטטוס נכשל', err);
        this.notify.errorFromServer(err, 'שינוי הסטטוס נכשל');
      },
    });
  }
}
