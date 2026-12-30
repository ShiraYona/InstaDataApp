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
  value: string;
  label: string;
}

export { Task };

interface TaskStore {
  tasks: Task[];
  comments: CommentEntry[];
  histories: HistoryEntry[];
}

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

const ALL_PERIOD = 'ALL_PERIOD';
const COMPLETION_SCOPES: { value: string; label: string }[] = [
  { value: ALL_PERIOD, label: 'כל המשימות' },
  { value: 'LAST_7', label: '7 ימים אחרונים' },
  { value: 'LAST_30', label: '30 ימים אחרונים' },
  { value: 'LAST_90', label: '90 ימים אחרונים' },
];

const PAGE_SIZE = 20;

const ALL_VALUE = '';
const ALL_OPTION_LABEL = 'הכל';
function withAllOption(
  options: readonly { value: string; label: string }[],
): SelectOption[] {
  return [{ value: ALL_VALUE, label: 'הכל' }, ...options];
}

const MIN_DROPDOWN_WIDTH = 190;

const METRIC_FOCUS_QUERY: Record<Exclude<MetricKey, ''>, string> = {
  open: 'OPEN',
  progress: 'PROGRESS',
  late: 'LATE',
  high: 'HIGH',
  completed: 'COMPLETED',
  rate: 'ON_TIME_COMPLETED',
};

const MAX_TITLE = 150;
const MAX_DESCRIPTION = 2000;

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
  styles: [
    `
      /* תיבה רגילה בפריסת שורה אחת: הכיתוב מימין, החץ משמאל,
         שניהם באותו קו אנכי — בדיוק כמו שאר שדות הבחירה במסך. */
      .periodline p-select.period .p-select {
        display: inline-flex !important;
        flex-direction: row !important;
        flex-wrap: nowrap !important;
        align-items: center !important;
        justify-content: flex-start !important;
        width: 100% !important;
        height: 40px !important;
        border-radius: 9px !important;
        font-size: 14px !important;
        padding: 0 12px !important;
        direction: rtl;
      }
      .periodline p-select.period .p-select-label {
        display: flex !important;
        align-items: center !important;
        justify-content: flex-start !important;
        flex: 1 1 auto !important;
        width: auto !important;
        min-width: 0 !important;
        height: auto !important;
        padding: 0 !important;
        font-size: 14px !important;
        font-weight: 400 !important;
        color: #243b58 !important;
        text-align: right !important;
        font-family: Arial, 'Segoe UI', sans-serif !important;
      }
      .periodline p-select.period .p-select-label .dd-label {
        display: block !important;
        flex: 1 1 auto !important;
        min-width: 0 !important;
        text-align: right !important;
      }
      .periodline p-select.period .p-select-dropdown {
        flex: 0 0 auto !important;
        width: 1.6rem !important;
        min-width: 1.6rem !important;
        height: auto !important;
        margin: 0 6px 0 0 !important;
        padding: 0 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        align-self: center !important;
        color: #7c91ab !important;
      }
      .periodline p-select.period .p-select-dropdown svg,
      .periodline p-select.period .p-select-dropdown .p-icon {
        display: block !important;
        flex: 0 0 auto !important;
        width: 10px !important;
        height: 10px !important;
      }
    `,
  ],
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
  readonly periodOptions: { value: string; label: string }[] = COMPLETION_SCOPES.map((p) => ({
    value: p.value,
    label: p.label,
  }));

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
  readonly metricsError = signal(false);
  readonly metricsLoading = signal(false);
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
  readonly currentUserId = signal<string | null>(null);
  readonly user = signal<string | null>(null);
  readonly teamRole = signal<number | null>(null);
  readonly view = signal<View>(DEFAULT_VIEW);
  readonly period = signal<string>(ALL_PERIOD);
  readonly keyword = signal('');
  readonly filters = signal<Filters>(EMPTY_FILTERS());
  readonly selected = signal<Record<MultiFilterKey, string[]>>({
    status: [],
    priority: [],
    team: [],
    worker: [],
    source: [],
    state: [],
  });
  readonly sort = signal<keyof Task>('DueDate');
  readonly direction = signal<'asc' | 'desc'>('asc');
  readonly loaded = signal(PAGE_SIZE);
  readonly metricFocus = signal<MetricKey | ''>('');
  readonly commentsDraft = signal('');
  readonly modalTitle = signal<string | null>(null);
  readonly showCreateTask = signal(false);
  readonly dueFromDate = signal<Date | null>(null);
  readonly dueToDate = signal<Date | null>(null);
  readonly dueFromMax = computed<Date | null>(() => this.dueToDate());
  readonly dueToMin = computed<Date | null>(() => this.dueFromDate());
  readonly detailId = signal<number | null>(null);
  readonly detailTab = signal('info');
  readonly statusMenuOpen = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly form = signal<FormModel | null>(null);
  readonly working = signal(false);
  readonly formErrors = signal<FormErrors>({});
  readonly creating = signal(false);
  private readonly formSnapshot = signal<FormModel | null>(null);
  private readonly routeTaskId = signal<number | null>(null);
  private listReady = false;
  private routeIdPending: number | null = null;
  private listScrollTop = 0;
  private listWindowY = 0;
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
  private resetRequestId = 0;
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
        this.metricsError.set(m === null);
        if (m) this.metrics.set(m);
        this.settleMetricsWaiters(m !== null);
      });
    this.track(() => [
      this.view(),
      this.keyword(),
      this.filters(),
      this.sort(),
      this.direction(),
      this.metricFocus(),
      this.period(),
    ]);
  }
  private settleResetWaiters(requestId: number, success: boolean): void {
    if (!this.listResetWaiters.length) return;
   
    const stale = this.listResetWaiters.filter((w) => w.id < requestId).length;
    this.listResetWaiters = this.listResetWaiters.filter((w) => w.id >= requestId);
    if (stale > 0) this.settleMetricsWaiters(false);
    if (requestId !== this.resetRequestId) return;
    const waiters = this.listResetWaiters;
    this.listResetWaiters = [];
    waiters.forEach((w) => w.ok(success));
  }
  private settleMetricsWaiters(success: boolean): void {
    const waiters = this.metricsRetryWaiters;
    this.metricsRetryWaiters = [];
    waiters.forEach((ok) => ok(success));
  }
  requestList(): void {
    this.loaded.set(PAGE_SIZE);
    this.listReq.next('reset');
    this.metricsReq.next();
  }
  private refreshAfterChange(): void {
    this.requestList();
  }
  private resetStore(): void {
    this.store.update((s) => ({ ...s, tasks: [] }));
    this.totalCount.set(0);
    this.focusTaskId.set(null);
    this.loadError.set(false);
  }
  private track(getter: () => unknown): void {
    effect(
      () => {
        getter();
        this.syncAllSelectLikeValues();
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
    const status = this.realFilterValues(f.status);
    const priority = this.realFilterValues(f.priority);
    const source = this.realFilterValues(f.source);
    const state = this.realFilterValues(f.state);
    const team = this.realFilterValues(f.team);
    const worker = this.realFilterValues(f.worker);
    const query: TaskQuery = {
      search: this.keyword() || null,
      status: status.length ? status : null,
      priority: priority.length ? priority : null,
      sourceType: source.length ? source : null,
      state: state.length ? state.map((s) => s.toUpperCase()) : null,
      teamID: team.length ? team.map((t) => +t) : null,
      dueFrom: f.dueFrom || null,
      dueTo: f.dueTo || null,
      assignedUserID: worker.length
        ? worker
        : view === 'MY_TASKS'
          ? this.user()
            ? [this.user()!]
            : null
          : null,
      explicitAssignee: worker.length > 0,
      overdueOnly: view === 'OVERDUE',
      metricFocus: focus ? METRIC_FOCUS_QUERY[focus] || null : null,
      completionScope: this.period() === ALL_PERIOD ? null : this.period(),
      sortKey: String(this.sort()),
      sortDirection: this.direction(),
      skip: 0,
      take: this.loaded(),
    };

    return query;
  }
  private loadLookups(): void {
    this.api.getLookups().subscribe({
      next: (l) => {
        const teams = l.teams.map((t) => ({ id: Number(t.value), name: t.label }));
        this.teamsSignal.set(teams);
        this.peopleSignal.set(
          l.people.map((p) => ({ id: p.value, name: p.label, team: p.teamID ?? 0 })),
        );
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
    const teams = new Set(this.realFilterValues(this.filters().team).map((t) => Number(t)));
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
  onPeriodChange(value: string): void {
    this.period.set(value);
    this.loaded.set(PAGE_SIZE);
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
  teamSelectOptions(): SelectOption[] {
    return withAllOption(
      this.teamFilterOptions().map((t) => ({ value: String(t.value), label: t.label })),
    );
  }
  workerSelectOptions(): SelectOption[] {
    return withAllOption(this.workerFilterOptions());
  }
  readonly allFiltered = computed(() => this.store().tasks);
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
  setRole(value: string): void {
    const role = value as Role;
    if (role === this.role()) return;
    this.role.set(role);
    this.resetRoleScope();
  }
  private resetRoleScope(): void {
    this.view.set('MY_TASKS');
    this.dueFromDate.set(null);
    this.dueToDate.set(null);
    this.filters.set(EMPTY_FILTERS());
    this.resetSelectedFilters();
    this.keyword.set('');
    this.metricFocus.set('');
    this.period.set(ALL_PERIOD);
    this.loaded.set(PAGE_SIZE);
    if (this.role() === 'employee') this.user.set(this.currentUserId());
  }
  readonly myUserName = computed(() => {
    const id = this.currentUserId();
    if (!id) return 'המשתמש המחובר';
    return this.peopleSignal().find((p) => p.id === id)?.name ?? id;
  });
  setView(v: View): void {
    const previous = this.view();
    if (v === previous) {
      return;
    }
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
  isOptionChecked(
    item: unknown,
    values: readonly string[],
    allValues: readonly string[],
  ): boolean {
    if (this.isAllItem(item)) {
      return this.allChecked(values, allValues);
    }
    const value = this.optionValueOf(item);
    return value !== null && values.includes(value);
  }
  private allChecked(values: readonly string[], allValues: readonly string[]): boolean {
    if (!allValues.length) return false;
    const real = this.realFilterValues(values);
    return real.length === allValues.length && allValues.every((v) => real.includes(v));
  }
  private optionValueOf(item: unknown): string | null {
    const value =
      item !== null && typeof item === 'object'
        ? (item as { value?: unknown }).value
        : item;
    return value == null || value === '' ? null : String(value);
  }
  isAllItem(item: unknown): boolean {
    if (item === null || item === undefined) return false;
    if (typeof item !== 'object') return false;
    const option = item as { value?: unknown; label?: unknown };
    if (option.value === ALL_VALUE) return true;
    return option.value == null && this.optionLabel(item) === ALL_OPTION_LABEL;
  }
  optionLabel(item: unknown): string {
    if (item !== null && typeof item === 'object') {
      const option = item as { value?: unknown; label?: unknown };
      if (option.label != null) return String(option.label);
      return option.value == null ? ALL_OPTION_LABEL : String(option.value);
    }
    return item == null ? '' : String(item);
  }
  filterOptionValues(key: MultiFilterKey): string[] {
    switch (key) {
      case 'status':
        return this.statusOptions.map((o) => String(o.value));
      case 'priority':
        return this.priorityOptions.map((o) => String(o.value));
      case 'source':
        return this.sourceOptions.map((o) => String(o.value));
      case 'state':
        return this.stateOptions.map((o) => String(o.value));
      case 'team':
        return this.teamFilterOptions().map((t) => String(t.value));
      default:
        return this.workerFilterOptions().map((w) => String(w.value));
    }
  }
  
  onFilterOptionClick(event: Event, key: MultiFilterKey, item: unknown): void {
    event.stopPropagation();
    event.preventDefault();
    if (this.isAllItem(item)) {
      this.toggleAllOption(key, item);
      return;
    }
    const value = this.optionValueOf(item);
    if (value === null) return;
    this.toggleOption(key, value);
  }
  toggleAllOption(key: MultiFilterKey, item: unknown): void {
    if (!this.isAllItem(item)) return;
    const allValues = this.filterOptionValues(key);
    const wasAll = this.allChecked(this.selected()[key], allValues);
    this.applyMultiSelection(key, wasAll ? [] : [ALL_VALUE, ...allValues]);
  }

  toggleOption(key: MultiFilterKey, value: string): void {
    const current = this.realFilterValues(this.selected()[key]);
    const next = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
    this.applyMultiSelection(key, this.withAllMarker(key, next));
  }
  private applyMultiSelection(key: MultiFilterKey, values: readonly string[]): void {
    const checked = [...values];
    this.selected.update((s) => ({ ...s, [key]: checked }));
    this.filters.update((f) => ({ ...f, [key]: this.effectiveFilterValues(key, checked) }));
    this.loaded.set(PAGE_SIZE);
  }
  private withAllMarker(key: MultiFilterKey, values: readonly string[]): string[] {
    const real = this.realFilterValues(values);
    const allValues = this.filterOptionValues(key);
    const allChecked = allValues.length > 0 && allValues.every((v) => real.includes(v));
    return allChecked ? [ALL_VALUE, ...allValues] : real;
  }
  private effectiveFilterValues(key: MultiFilterKey, checked: readonly string[]): string[] {
    const real = this.realFilterValues(checked);
    const allValues = this.filterOptionValues(key);
    const noEffectiveFilter =
      real.length === 0 || (allValues.length > 0 && real.length === allValues.length);
    return noEffectiveFilter ? [] : real;
  }
  private syncAllSelectLikeValues(): void {
    (['status', 'priority', 'team', 'worker', 'source', 'state'] as MultiFilterKey[]).forEach((k) =>
      this.syncSelectLikeValue(k),
    );
  }
  syncSelectLikeValue(key: MultiFilterKey): void {
    const effective = this.effectiveFilterValues(key, this.selected()[key]);
    if (this.sameMembers(this.filters()[key], effective)) return;
    this.filters.update((f) => ({ ...f, [key]: [...effective] }));
  }
  private sameMembers(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((v) => b.includes(v));
  }
  private realFilterValues(values: readonly string[]): string[] {
    return values.filter((v) => v !== '' && v !== ALL_VALUE);
  }
  onMultiOptionChange(key: MultiFilterKey, value: unknown): void {
    const incoming = (Array.isArray(value) ? value : [value])
      .map((v) => (v !== null && typeof v === 'object' ? (v as { value?: unknown }).value : v))
      .filter((v): v is string | number => typeof v === 'string' || typeof v === 'number')
      .map((v) => String(v))
      .filter((v) => v !== '');
    const allValues = this.filterOptionValues(key);
    const next = !incoming.length
      ? allValues
      : this.sameMembers(incoming, this.realFilterValues(this.selected()[key]))
        ? this.selected()[key]
        : this.withAllMarker(key, incoming);
    this.applyMultiSelection(key, next);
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
  multiLabel(
    values: readonly string[] | readonly number[],
    options: readonly { value: unknown; label: string }[],
  ): string {
    const real = this.realFilterValues(values.map(String));
    if (!real.length) {
      return 'הכל';
    }
    return real
      .map((v) => options.find((o) => String(o.value) === String(v))?.label ?? String(v))
      .join(', ');
  }
  filterSummary(values: readonly string[], labels: Record<string, string>): string {
    const real = this.realFilterValues(values);
    if (!real.length) {
      return 'הכל';
    }
    return real.map((v) => labels[v] ?? v).join(', ');
  }
  setFilter(key: 'dueFrom' | 'dueTo', value: string | null): void {
    this.filters.update((f) => ({ ...f, [key]: value == null ? '' : String(value) }));
    this.loaded.set(PAGE_SIZE);
  }

  onDateFilterChange(key: 'dueFrom' | 'dueTo', value: Date | null): void {
    let picked = value instanceof Date ? value : null;
    if (!picked) {
      (key === 'dueFrom' ? this.dueFromDate : this.dueToDate).set(null);
      this.setFilter(key, null);
      return;
    }
    if (key === 'dueFrom') {
      const to = this.dueToDate();
      if (to && picked > to) {
        picked = to;
        this.notify.warn('"מתאריך" לא יכול להיות מאוחר מ"עד תאריך" — לא נבחר תאריך מוקדם יותר');
      }
      this.dueFromDate.set(picked);
    } else {
      const from = this.dueFromDate();
      if (from && picked < from) {
        picked = from;
        this.notify.warn('"עד תאריך" לא יכול להיות מוקדם מ"מתאריך" — לא נבחר תאריך מאוחר יותר');
      }
      this.dueToDate.set(picked);
    }
    this.setFilter(key, this.toIso(picked) || null);
  }
  private toIso(value: Date): string {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  clearFilters(): void {
    this.resetStore();
    this.dueFromDate.set(null);
    this.dueToDate.set(null);
    this.loading.set(true);
    this.keyword.set('');
    this.filters.set(EMPTY_FILTERS());
    this.resetSelectedFilters();
    this.metricFocus.set('');
    this.loaded.set(PAGE_SIZE);
  }
  private resetSelectedFilters(): void {
    this.selected.set({ status: [], priority: [], team: [], worker: [], source: [], state: [] });
  }
  toggleMetric(key: MetricKey): void {
    const next = this.metricFocus() === key ? '' : key;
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
  retryMetrics(): void {
    this.metricsError.set(false);
    this.metricsRetryWaiters.push((success) => {
      if (success) this.notify.success('המדדים נטענו מחדש');
    });
    this.metricsReq.next();
  }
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
    this.role.set('admin');
    this.resetRoleScope();
    this.setView('ALL');
    this.closeModal();
    if (this.lookupFailure()) this.loadLookups();
    this.notify.success('הנתונים נטענו מחדש');
  }
  private takeFormSnapshot(): void {
    this.formSnapshot.set(this.form() ? { ...this.form()! } : null);
  }
  private hasUnsavedChanges(mode: 'edit' | 'detail' = 'edit'): boolean {
    if (mode === 'detail') {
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
  private exitEdit(): void {
    this.form.set(null);
    this.formSnapshot.set(null);
    this.formErrors.set({});
    this.editingId.set(null);
    this.editMode.set(false);
  }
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
  cancelForm(): void {
    if (!this.hasUnsavedChanges('edit')) {
      this.exitEdit();
      return;
    }
    this.confirmDiscard('cancel');
  }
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
  openCreate(): void {
    this.showCreateTask.set(true);
  }

  onTaskCreated(created?: TaskDto): void {
    this.showCreateTask.set(false);
    this.requestList();
    if (!created) return;
    this.verifyTaskVisible(created);
  }

  readonly createdOutsideList = signal<Task | null>(null);
  private verifyTaskVisible(created: TaskDto): void {
    const query = this.buildQuery();
    this.api.findPosition(created.taskID, query).subscribe({
      next: ({ position }) => {
        if (position === null) {
          this.createdOutsideList.set(fromDto(created));
          return;
        }
        if (position < this.loaded()) {
          this.createdOutsideList.set(null);
          return;
        }
        this.loaded.set(position + 1);
        this.focusTaskId.set(created.taskID);
        this.notify.info('המשימה נוצרה — מוצגת ברשימה');
      },
      error: (err) => {
        console.error('בדיקת הצגת המשימה החדשה נכשלה', err);
      },
    });
  }

  readonly focusTaskId = signal<number | null>(null);

  dismissCreatedNotice(): void {
    this.createdOutsideList.set(null);
  }

  resetFiltersToTask(): void {
    const t = this.createdOutsideList();
    if (!t) return;
    this.createdOutsideList.set(null);
    this.clearFilters();
    this.setView('ALL');
    this.loaded.set(PAGE_SIZE);
    this.focusTaskId.set(t.TaskID);
    this.openDetails(t.TaskID);
  }
  readonly editMode = signal(false);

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
  readonly editSourceView = computed<TaskSourceView | null>(() => {
    const t = this.editingTask;
    if (!t) return null;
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
  private finishCreate(done: () => void): void {
    this.creating.set(false);
    this.working.set(false);
    done();
  }

  onRowClick(event: Event, id: number): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [data-no-row-click]')) {
      return;
    }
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
        if (this.hasMore() && !this.loadingMore()) this.listReq.next('append');
      },
      error: (err) => {
        console.error('טעינת המשימה נכשלה', err);
        this.notify.warn('לא ניתן לטעון את המשימה, ייתכן שאין הרשאה לצפייה בה');
        this.clearRouteTaskId();
      },
    });
  }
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
        if (id === null && this.detailId() !== null) {
          this.closeDetailSafely();
          return;
        }
        sync();
      });
  }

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

  private restoreScroll(): void {
    if (this.detailId() !== null || this.readTaskIdFromRoute() !== null) return;
    this.restoreListScroll();
  }

  private restoreListScroll(): void {
    const top = this.listScrollTop;
    const winY = this.listWindowY;
    requestAnimationFrame(() => {
      const host = this.elRef.nativeElement;
      if (!host.isConnected) return;
      const scroller = host.closest('.page-contect') as HTMLElement | null;
      if (scroller) scroller.scrollTop = top;
      else window.scrollTo({ top: winY, behavior: 'instant' as ScrollBehavior });
    });
  }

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
  pickStatus(id: number, status: Status): void {
    this.statusMenuOpen.set(false);
    if (status === 'CANCELLED') {
      this.confirmCancel(id);
      return;
    }
    this.changeStatus(id, status);
  }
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
  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeStatusMenu();
  }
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
