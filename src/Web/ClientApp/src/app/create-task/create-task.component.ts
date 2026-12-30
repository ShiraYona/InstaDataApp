import { CommonModule } from '@angular/common';
import {
  ChangeDetectorRef,
  Component,
  computed,
  effect,
  inject,
  Injector,
  input,
  OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MessageModule } from 'primeng/message';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { ConfirmationService } from 'primeng/api';
import { NotificationService } from '../shared/services/notification.service';
import {
  LookupItemDto,
  MetricLookupItemDto,
  TaskApiService,
  TaskDto,
} from '../tasks-control/task-api.service';
import {
  createSourceView,
  metricLabel,
  sourceTypeLabel,
  TaskOrigin,
  TaskSourceView,
} from '../tasks-control/task-source';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { Select, SelectModule } from 'primeng/select';
import { DatePicker, DatePickerModule } from 'primeng/datepicker';
export interface CreateTaskSource {
  origin?: TaskOrigin;
  sourceSystemCode?: string | null;
  sourceEntityType?: string | null;
  sourceEntityId?: string | null;
  sourceURL?: string | null;
  metricId?: number | null;
}

export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export interface Team {
  id: number;
  name: string;
}

export interface Person {
  id: string;
  name: string;
  team: number;
}

type FormKey = keyof FormModel;
type FormErrors = Partial<Record<FormKey, string>>;

interface FormModel {
  title: string;
  description: string;
  team: string;
  assigned: string;
  priority: Priority;
  due: string;
  sourceURL: string;
  metricID: string;
}

const PRIORITY_LABELS: Record<Priority, string> = {
  LOW: 'נמוכה',
  MEDIUM: 'בינונית',
  HIGH: 'גבוהה',
  URGENT: 'דחופה',
};

const MAX_TITLE = 150;
const MAX_DESCRIPTION = 2000;

function normalizeText(value: string): string {
  return value.trim().toLowerCase();
}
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

const EMPTY_CREATE_FORM = (): FormModel => ({
  title: '',
  description: '',
  team: '1',
  assigned: '',
  priority: 'MEDIUM',
  due: datePlus(3),
  sourceURL: '',
  metricID: '',
});

const INITIAL_CREATE_FORM = (src: TaskSourceView): FormModel => ({
  ...EMPTY_CREATE_FORM(),
  sourceURL: src.sourceURL ?? '',
  metricID: src.metricID == null ? '' : String(src.metricID),
});

@Component({
  selector: 'app-create-task',
  standalone: true,
  imports: [CommonModule, FormsModule, MessageModule, ProgressSpinnerModule, ConfirmDialogModule, SelectModule, DatePickerModule],
  providers: [ConfirmationService],
  templateUrl: './create-task.component.html',
  styleUrl: './create-task.component.scss',
})
export class CreateTaskComponent implements OnInit {
  private readonly api = inject(TaskApiService);
  private readonly notify = inject(NotificationService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly cdr = inject(ChangeDetectorRef);
  readonly source = input<CreateTaskSource | null>(null);
  readonly sourceView = computed(() => createSourceView(this.source() ?? {}));
  readonly hasSourceDetails = computed(() => {
    const s = this.sourceView();
    return !!(s.sourceSystemCode || s.sourceEntityType || s.sourceEntityID || s.metricID);
  });

  readonly sourceTypeLabel = sourceTypeLabel;
  readonly metricLabel = metricLabel;
  readonly created = output<TaskDto>();
  readonly closed = output<void>();
  readonly form = signal<FormModel | null>(null);
  readonly formErrors = signal<FormErrors>({});
  readonly working = signal(false);
  readonly creating = signal(false);
  private readonly formSnapshot = signal<string | null>(null);
  private readonly teamsSignal = signal<Team[]>([]);
  private readonly peopleSignal = signal<Person[]>([]);
  readonly lookupsLoading = signal(false);

  readonly priorityOptions = (Object.keys(PRIORITY_LABELS) as Priority[]).map((k) => ({
    value: k,
    label: PRIORITY_LABELS[k],
  }));
  private readonly metricsSignal = signal<MetricLookupItemDto[]>([]);
  private readonly metricQuery = signal('');

  readonly metricIDOptions = computed(() => {
    const term = normalizeText(this.metricQuery());
    return this.metricsSignal()
      .filter(
        (m) =>
          !term ||
          String(m.metricID).startsWith(term) ||
          normalizeText(m.metricName).includes(term),
      )
      .map((m) => ({
        value: String(m.metricID),
        label: `${m.metricID} · ${m.metricName}`,
        metricName: m.metricName,
      }));
  });

  private overlayOpen = false;

  private readonly metricSelectRef = viewChild<Select>('metricSelect');

  private metricSelect(): Select | undefined {
    return this.metricSelectRef();
  }
  private metricChipPending = signal(false);
  private readonly metricInputEvents = signal(0);

  private beginMetricEvent(): void {
    this.metricChipPending.set(true);
  }

  private readonly metricChipEffect = effect(
    () => {
      if (this.metricInputEvents() > 0 && this.metricChipPending()) {
        setTimeout(() => this.metricChipPending.set(false));
      }
    },
    { injector: inject(Injector) },
  );
  private readonly metricCommitOnClose = signal(false);
  private metricTypedText = '';
  private readonly metricOption = computed(() => {
    const id = this.form()?.metricID ?? '';
    return id ? this.metricIDOptions().find((o) => o.value === id) ?? null : null;
  });
  readonly metricChip = computed(() => {
    const option = this.metricOption();
    if (!option || this.metricChipPending()) return null;
    // הקלדה מדויקת אינה "נעולה" עד אישור מפורש, כדי שאפשר יהיה להמשיך להקליד
    return this.metricCommitOnClose() ? option : null;
  });

  onMetricValueChange(value: string | null): void {
    this.metricInputEvents.update((n) => n + 1);
    const text = value ?? '';
    const picked = this.metricIDOptions().find((o) => o.value === text);

    if (text === '') {
      this.metricTypedText = '';
      this.metricCommitOnClose.set(false);
      this.metricQuery.set('');
      this.markTouched('metricID');
      this.updateForm('metricID', '');
      return;
    }

    if (picked) {
      this.metricTypedText = text;
      this.metricQuery.set(text);
      this.updateForm('metricID', picked.value);
      this.ensureMetricOverlayOpen();
      return;
    }

    this.metricTypedText = text;
    this.metricCommitOnClose.set(false);
    this.metricQuery.set(text);
    this.updateForm('metricID', '');
    this.ensureMetricOverlayOpen();
  }

  private ensureMetricOverlayOpen(): void {
    if (!this.overlayOpen) this.openMetricOverlay();
  }
  pickMetricOption(value: string): void {
    this.metricCommitOnClose.set(true);
    this.metricTypedText = '';
    this.metricQuery.set('');
    this.markTouched('metricID');
    this.updateForm('metricID', value);
    this.metricSelect()?.hide();
  }

  onMetricKeydown(event: KeyboardEvent, select: Select): void {
    if (event.key !== 'Enter' && event.key !== 'Tab') return;
    event.preventDefault();

    const typed = this.metricTypedText;
    this.metricTypedText = '';
    this.metricCommitOnClose.set(true);

    if (event.key === 'Tab') return;

    if (this.form()?.metricID) return;
    const highlighted = select.el.nativeElement
      .ownerDocument
      .querySelector('.tasks-dd .p-select-option.p-focus') as HTMLElement | null;
    if (highlighted) {
      highlighted.click();
      return;
    }
    if (typed) this.metricQuery.set(typed);
  }

  onMetricBlur(): void {
    if (this.form()?.metricID) this.metricCommitOnClose.set(true);
    this.metricTypedText = '';
    this.metricInputEvents.update((n) => n + 1);
  }

  onMetricFocusIn(): void {
    this.beginMetricEvent();
    this.metricInputEvents.update((n) => n + 1);
  }

  onMetricInputClick(select: Select): void {
    this.beginMetricEvent();
    this.metricInputEvents.update((n) => n + 1);
    if (this.metricQuery().trim() === '' && !this.overlayOpen) select.show(true);
  }

  openMetricOverlay(): void {
    const select = this.metricSelect();
    if (!select) return;
    this.overlayOpen = true;
    select.show();
  }

  clearMetric(select: Select | null): void {
    this.beginMetricEvent();
    this.metricQuery.set('');
    this.markTouched('metricID');
    this.updateForm('metricID', '');
    if (select) setTimeout(() => select.show(true));
  }

  pinOverlay(component: Select | DatePicker): void {
    const place = (attempt: number): void => {
      const panel = document.querySelector<HTMLElement>('.tasks-dd-overlay, .p-datepicker-panel.p-overlay');
      if (!panel) {
        if (attempt < 20) setTimeout(() => place(attempt + 1), 16);
        return;
      }
      if (!panel.isConnected) return;
      const anchor = component.el.nativeElement as HTMLElement;
      const rect = anchor.getBoundingClientRect();
      const panelHeight = panel.offsetHeight;
      const panelWidth = panel.offsetWidth;
      const spaceBelow = window.innerHeight - rect.bottom - 8;
      const spaceAbove = rect.top - 8;
      panel.style.position = 'fixed';
      panel.style.margin = '0';
      panel.style.top =
        panelHeight <= spaceBelow || spaceBelow >= spaceAbove
          ? `${rect.bottom + 4}px`
          : `${Math.max(8, rect.top - panelHeight - 4)}px`;
      panel.style.insetInlineStart = 'auto';
      panel.style.left = `${Math.min(rect.right - panelWidth, window.innerWidth - panelWidth - 8)}px`;
    };
    place(0);
  }

  onMetricOverlayShow(): void {
    this.overlayOpen = true;
    this.onSelectOpen('metricID');
  }

  onMetricOverlayHide(): void {
    this.overlayOpen = false;
    this.onSelectClosed('metricID');
  }

  private focusMetricInput(select: Select): void {
    setTimeout(() => {
      const input = select.el.nativeElement.querySelector(
        'input.p-inputtext',
      ) as HTMLInputElement | null;
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    });
  }

  onMetricChipKeydown(event: KeyboardEvent, select: Select): void {
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      this.clearMetric(select);
      return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      this.clearMetric(select);
      this.metricQuery.set(event.key);
      this.focusMetricInput(select);
    }
  }

  readonly teamSelectOptions = computed(() =>
    this.teamsSignal().map((t) => ({ value: String(t.id), label: t.name })),
  );

  workerSelectOptions(team: string): { value: string; label: string }[] {
    return this.workerOptionsForTeam(team);
  }

  readonly dueDate = computed<Date | null>(() => {
    const value = this.form()?.due ?? '';
    if (!value) return null;
    const d = new Date(`${value}T12:00:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  });

  readonly dueMinDate = computed<Date>(() => new Date(`${today()}T12:00:00`));

  private readonly dueTouched = signal(false);

  readonly dueFilled = computed(() => this.dueTouched() && !!this.form()?.due);

  onDueClick(): void {
    this.dueTouched.set(true);
    this.markTouched('due');
    this.cdr.detectChanges();
  }

  onDuePointerDown(): void {
    this.onDueClick();
  }

  onDueChange(value: Date | null): void {
    if (!value) {
      this.onSelectClosed('due');
      return;
    }
    this.dueTouched.set(true);
    this.onSelectChange('due', this.toIsoDate(value));
  }

  toIsoDate(value: Date | null): string {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) return '';
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  get teams(): Team[] {
    return this.teamsSignal();
  }

  ngOnInit(): void {
    this.form.set(INITIAL_CREATE_FORM(this.sourceView()));
    this.loadLookups();
    this.loadMetrics();
  }

  private loadMetrics(): void {
    this.api.getMetricCatalog().subscribe({
      next: (items) => this.metricsSignal.set(items),
      error: (err) => console.error('טעינת קטלוג המדדים נכשלה', err),
    });
  }

  private loadLookups(): void {
    this.lookupsLoading.set(true);
    this.api.getLookups().subscribe({
      next: (l) => {
        const teams: Team[] = l.teams.map((t: LookupItemDto) => ({
          id: Number(t.value),
          name: t.label,
        }));
        const people: Person[] = l.people.map((p: LookupItemDto) => ({
          id: p.value,
          name: p.label,
          team: p.teamID ?? 0,
        }));
        this.teamsSignal.set(teams);
        this.peopleSignal.set(people);
        const current = this.form();
        if (current && teams.length && !teams.some((t) => String(t.id) === current.team)) {
          this.form.set({ ...current, team: String(teams[0].id) });
        }
        this.takeFormSnapshot();
        this.lookupsLoading.set(false);
      },
      error: (err) => {
        console.error('טעינת קטלוגים נכשלה', err);
        this.takeFormSnapshot();
        this.lookupsLoading.set(false);
      },
    });
  }

  readonly touched = signal<ReadonlySet<keyof FormModel>>(new Set());

  private readonly dirty = signal(false);

  isFilled(key: keyof FormModel): boolean {
    const f = this.form();
    if (!f) return false;
    const value = f[key];
    return this.touched().has(key) && typeof value === 'string' && value.trim() !== '';
  }

  private readonly selectOpened = new Set<keyof FormModel>();
  private readonly selectPressedClosed = new Set<keyof FormModel>();

  onSelectOpen(key: keyof FormModel): void {
    if (this.selectOpened.has(key)) return;
    this.selectOpened.add(key);
    this.markTouched(key);
  }

  onSelectPointerDown(key: keyof FormModel): void {
    if (this.selectOpened.has(key)) this.selectPressedClosed.delete(key);
    else this.selectPressedClosed.add(key);
    this.onSelectOpen(key);
  }

  onSelectClosed(key: keyof FormModel): void {
    this.selectOpened.delete(key);
  }

  onSelectChange(key: keyof FormModel, value: string): void {
    if (this.selectOpened.has(key) && !this.selectPressedClosed.has(key)) this.markDirty();
    this.selectPressedClosed.delete(key);
    this.onSelectClosed(key);
    if (key === 'team') {
      this.onFormTeamChange(value);
      return;
    }
    this.markTouched(key);
    this.updateForm(key, value);
  }

markTouched(key: keyof FormModel): void {
  if (this.touched().has(key)) return;
  this.touched.update((prev) => new Set([...prev, key]));
}

private markDirty(): void {
  this.dirty.set(true);
}

  workerOptionsForTeam(team: string): { value: string; label: string }[] {
    return [
      { value: '', label: '— ללא שיוך —' },
      ...this.peopleSignal()
        .filter((p) => p.team === +team)
        .map((p) => ({ value: p.id, label: p.name })),
    ];
  }

  updateForm<K extends keyof FormModel>(key: K, value: FormModel[K]): void {
    this.form.update((f) => (f ? { ...f, [key]: value } : f));
    if (typeof value === 'string' && value.trim() !== '') this.markTouched(key);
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
    const person = this.peopleSignal().find((p) => p.id === (this.form()?.assigned ?? ''));
    const keepsAssigned = !!person && person.team === +value;
    this.form.update((f) =>
      f ? { ...f, team: value, assigned: keepsAssigned ? f.assigned : '' } : f,
    );
    if (value.trim() !== '') this.markTouched('team');
    if (!keepsAssigned) this.touched.update((prev) => new Set([...prev].filter((k) => k !== 'assigned')));
    this.formErrors.update((e) => {
      const next = { ...e };
      delete next.team;
      delete next.assigned;
      return next;
    });
  }
  private takeFormSnapshot(): void {
    const f = this.form();
    this.formSnapshot.set(f ? JSON.stringify(f) : null);
  }

  private hasUnsavedChanges(): boolean {
    if (this.dirty()) return true;
    const f = this.form();
    if (!f) return false;
    const baseline = this.formSnapshot();
    if (baseline === null) {
      this.takeFormSnapshot();
      return false;
    }
    return JSON.stringify(f) !== baseline;
  }

  /**
   * בדיקת כל שדות הטופס — אותה לוגיקה כמו בשרת (TasksController.Create),
   * כדי שהמשתמש יראה מה לא תקין מתחת לשדה עצמו, בלי המתנה לתשובת השרת.
   * @returns true אם כל השדות תקינים
   */
  private validateForm(f: FormModel): boolean {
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

  save(): void {
    if (this.working()) return;
    const f = this.form();
    if (!f) return;

    const title = f.title.trim();
    const description = f.description.trim();

    if (!this.validateForm(f)) return;

    const src = this.sourceView();
    const sys = src.sourceSystemCode;
    const entityType = src.sourceEntityType;
    const entityId = src.sourceEntityID;
    const hasSource = !!(sys || entityType || entityId);

    const sourceURL = f.sourceURL.trim();
    const metric = f.metricID.trim();
    const metricID = metric ? Number(metric) : null;
    if (metricID !== null && Number.isNaN(metricID)) {
      this.notify.warn('מזהה הנתון שנבחר אינו תקין');
      return;
    }
    if (hasSource && !(sys && entityType && entityId)) {
      this.notify.warn('קישור לרשומת מקור מחייב מערכת מקור, סוג ישות ומזהה ישות');
      return;
    }
    this.working.set(true);
    this.creating.set(true);

    this.api
      .create({
        taskTitle: title,
        taskDescription: description || null,
        teamID: +f.team,
        assignedUserID: f.assigned || null,
        priority: f.priority,
        dueDate: f.due,
        sourceType: src.sourceType,
        ...(hasSource
          ? {
              sourceSystemCode: sys,
              sourceEntityType: entityType,
              sourceEntityID: entityId,
            }
          : {}),
        sourceURL: sourceURL || null,
        metricID,
      })
      .subscribe({
        next: (created) => {
          this.finishCreate(() => {
            this.formSnapshot.set(null);
            this.form.set(null);
            this.notify.success('המשימה נוצרה בהצלחה');
            this.created.emit(created);
            this.closed.emit();
          });
        },
        error: (err) => {
          this.finishCreate(() => {
            console.error('יצירה נכשלה', err);
            this.notify.errorFromServer(err, 'יצירת המשימה נכשלה');
          });
        },
      });
  }

  private finishCreate(done: () => void): void {
    this.creating.set(false);
    this.working.set(false);
    done();
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.close();
  }

  close(): void {
    if (!this.hasUnsavedChanges()) {
      this.closed.emit();
      return;
    }
    this.confirmDiscard();
  }

  cancel(): void {
    this.close();
  }

  private confirmDiscard(): void {
    this.confirmationService.confirm({
      header: 'ביטול השינויים',
      message: 'מילאת פרטים בטופס המשימה החדשה. האם לבטל את השינויים ולסגור את החלון?',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'כן, בטל',
      rejectLabel: 'המשך בעריכה',
      acceptButtonStyleClass: 'dm-confirm__accept',
      rejectButtonStyleClass: 'dm-confirm__reject',
      dismissableMask: true,
      accept: () => this.closed.emit(),
    });
  }
}
