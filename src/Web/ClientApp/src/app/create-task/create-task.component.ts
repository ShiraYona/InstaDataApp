import { CommonModule } from '@angular/common';
import {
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
  /** שדות מקור רשות — נשלחים לשרת רק כשהמשתמש מילא אותם (או כשהגיעו מהמערכת) */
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

/** נרמול טקסט להשוואה בסינון: בלי רווחים בקצוות, באותיות קטנות */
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

/** טופס התחלתי — שני שדות המקור ממולאים מראש כשיש מקור מהמערכת, וניתנים לעריכה */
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
  /** פרטי המקור של היצירה — null ביצירה ידנית (סעיף 7.2.4.1) */
  readonly source = input<CreateTaskSource | null>(null);
  readonly sourceView = computed(() => createSourceView(this.source() ?? {}));
  /** סעיף 7.2.4.5 — פרטי המקור מוצגים רק כשהם הגיעו מהמערכת */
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
  /** הטקסט שהוקלד בשדה "מזהה נתון" ומסנן את הרשימה בזמן הקלדה */
  private readonly metricQuery = signal('');

  /**
   * אפשרויות "מזהה נתון" — כל השורות מטבלת המדדים, מסוננות בזמן אמת לפי הטקסט
   * שהוקלד: כל שורה שאינה מכילה את הטקסט (במזהה או בשם) יורדת מהרשימה,
   * ומחיקת תו מחזירה אותה.
   * השוואה במזהה לפי תחילת הערך (startsWith) — כדי שהקלדת "12" תביא 12 ו-120,
   * ולא מזהה שבאמצעו מופיע "12". בשם ההשוואה "מכיל" (אות בכל מקום בשם).
   * בחירה מתוך הרשימה בלבד: ערך שאינו בקטלוג נדחה בשרת (TasksController.Create).
   */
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
        /** השם מוצג בעמודה נפרדת בתבנית השורה (#item), לצד המזהה */
        metricName: m.metricName,
      }));
  });

  /** האם הרשימה של "מזהה נתון" פתוחה כרגע (לפי onShow/onHide של ה-p-select) */
  private overlayOpen = false;

  /** הפניה ל-p-select של "מזהה נתון" — לפתיחת הרשימה ולמציאת שדה הקלט הפנימי */
  private readonly metricSelectRef = viewChild<Select>('metricSelect');

  private metricSelect(): Select | undefined {
    return this.metricSelectRef();
  }

  /**
   * בחירה מתוך הרשימה מוצגת כ"גוש" נעול. כדי לא להחליף את שדה הקלט בזמן
   * שהדפדפן עצמו מעבד אירוע (ואז מאבד ממנו את הפוקוס), דגל ההמתנה נדלק בכל
   * אירוע של השדה, ומוסר רק כאשר מתחיל אירוע חדש (פוקוס/קלט/לחיצה) —
   * וארועי האירוע הקודם כבר אינם בתור.
   */
  private metricChipPending = signal(false);
  private readonly metricInputEvents = signal(0);

  private beginMetricEvent(): void {
    this.metricChipPending.set(true);
  }

  /** אחרי כל אירוע חדש: ההמתנה נגמרת ברנדור הבא (אירועי האירוע הקודם כבר הסתיימו) */
  private readonly metricChipEffect = effect(
    () => {
      if (this.metricInputEvents() > 0 && this.metricChipPending()) {
        setTimeout(() => this.metricChipPending.set(false));
      }
    },
    { injector: inject(Injector) },
  );

  /**
   * האם הבחירה נעשתה מהרשימה (או "הודבקה" כמזהה מלא), ולא בהקלדה שהגיעה
   * במקרה למזהה שלם: הקלדת "2" הייתה הופכת מיד לגוש ושוברת את "28" באמצע.
   * הקלדה תיצור גוש רק עם Enter/Tab/יציאה מהשדה או Enter על שורה מסומנת.
   */
  private readonly metricCommitOnClose = signal(false);

  /**
   * בחירה שהוקלדה ולא נבחרה מהרשימה. הטקסט הגולמי שהוקלד נשמר כאן בנפרד,
   * כי ה-p-select עצמו ממיר אותו לערך הבחירה ("2" → "2") — וכך "2" ו-"28"
   * נראים בו זהה. ברגע שהמשתמש ממשיך להקליד, החיפוש מושך את הטקסט המקורי.
   */
  private metricTypedText = '';

  /** מזהה הנתון שנבחר (מהטופס) — או null כשאין בחירה */
  private readonly metricOption = computed(() => {
    const id = this.form()?.metricID ?? '';
    return id ? this.metricIDOptions().find((o) => o.value === id) ?? null : null;
  });

  /** בחירה תקפה = המזהה קיים בקטלוג, כלומר הוגדר ID — ולא טקסט חיפוש */
  readonly metricChip = computed(() => {
    const option = this.metricOption();
    if (!option || this.metricChipPending()) return null;
    // הקלדה מדויקת אינה "נעולה" עד אישור מפורש, כדי שאפשר יהיה להמשיך להקליד
    return this.metricCommitOnClose() ? option : null;
  });

  /**
   * שינוי הערך של השדה (p-select עם editable מדווח גם הקלדות וגם בחירה מהרשימה,
   * וכולם מגיעים כאן — הקלדה קודם, ולאחריה הערך שנבחר).
   *  • טקסט ידני = חיפוש בלבד: הבחירה מתבטלת, והרשימה מסוננת.
   *  • ערך שמתאים לשורה בקטלוג = בחירה אמיתית (מהרשימה או הקלדת מזהה מדויק).
   */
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
      // הקלדה שהגיעה בדיוק למזהה קיים — עדיין לא נעילה: המשתמש ממשיך להקליד
      // (למשל "2" ואז "8" כדי להגיע ל-28). הגוש ייווצר רק באישור מפורש.
      this.metricTypedText = text;
      this.metricQuery.set(text);
      this.updateForm('metricID', picked.value);
      this.ensureMetricOverlayOpen();
      return;
    }

    // טקסט חלקי — חיפוש בלבד; הבחירה מתבטלת
    this.metricTypedText = text;
    this.metricCommitOnClose.set(false);
    this.metricQuery.set(text);
    this.updateForm('metricID', '');
    this.ensureMetricOverlayOpen();
  }

  private ensureMetricOverlayOpen(): void {
    if (!this.overlayOpen) this.openMetricOverlay();
  }

  /**
   * בחירת שורה מהרשימה (pTemplate="item") — בחירה מפורשת: מתקבלת מיד כגוש.
   * קודם נסגרת הרשימה כדי ש-onHide לא ידרוס את הבחירה.
   */
  pickMetricOption(value: string): void {
    this.metricCommitOnClose.set(true);
    this.metricTypedText = '';
    this.metricQuery.set('');
    this.markTouched('metricID');
    this.updateForm('metricID', value);
    this.metricSelect()?.hide();
  }

  /**
   * Enter בשדה: מריצים קודם את אישור ההקלדה (כדי ש"2"+"8" יהפוך ל-28),
   * ואם אין מזהה שלם — נותנים ל-p-select לבחור את השורה המסומנת.
   */
  onMetricKeydown(event: KeyboardEvent, select: Select): void {
    if (event.key !== 'Enter' && event.key !== 'Tab') return;
    event.preventDefault();

    const typed = this.metricTypedText;
    this.metricTypedText = '';
    this.metricCommitOnClose.set(true);

    if (event.key === 'Tab') return;

    if (this.form()?.metricID) return;
    // אין מזהה שלם — Enter על שורה מסומנת בוחר אותה
    const highlighted = select.el.nativeElement
      .ownerDocument
      .querySelector('.tasks-dd .p-select-option.p-focus') as HTMLElement | null;
    if (highlighted) {
      highlighted.click();
      return;
    }
    // אין בחירה כלל: משאירים את השדה פתוח עם החיפוש הנוכחי
    if (typed) this.metricQuery.set(typed);
  }

  /** יציאה מהשדה: הקלדה שהגיעה למזהה שלם מתקבלת כבחירה (אם לא — נשארת כחיפוש) */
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

  /** פתיחת הרשימה — כדי שהקלדה תמיד תראה תוצאות מסוננות */
  openMetricOverlay(): void {
    const select = this.metricSelect();
    if (!select) return;
    this.overlayOpen = true;
    select.show();
  }

  /** מחיקת הבחירה בכפתור ה-X או ב-Backspace — חזרה לשדה חיפוש ריק */
  clearMetric(select: Select | null): void {
    this.beginMetricEvent();
    this.metricQuery.set('');
    this.markTouched('metricID');
    this.updateForm('metricID', '');
    if (select) setTimeout(() => select.show(true));
  }

  /**
   * מקבע את הפאנל שנפתח (רשימה / יומן) מעל כל השכבות: הקומפוננטה הוסרה
   * לקצה ה-body כדי שלא ייחתך בגבול הדיאלוג, וכאן מחשבים לו מיקום מוחלט
   * ביחס לשדה עצמו — גם אם הדיאלוג גולל בין הפתיחה למיקום.
   */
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

  /** מחזיר את הפוקוס לשדה החיפוש הפנימי, עם הסמן בסוף הטקסט */
  private focusMetricInput(select: Select): void {
    setTimeout(() => {
      const input = select.el.nativeElement.querySelector(
        'input.p-inputtext',
      ) as HTMLInputElement | null;
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    });
  }

  /**
   * מקלדת בגוש: Backspace/Delete מוחקים את כל הבחירה ופותחים חיפוש חדש;
   * הקלדת תו מתחילה חיפוש חדש מהתו שהוקלד.
   */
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

  /** אפשרויות "צוות מטפל" ל-p-select — הערכים כמחרוזת, כמו בטופס */
  readonly teamSelectOptions = computed(() =>
    this.teamsSignal().map((t) => ({ value: String(t.id), label: t.name })),
  );

  /** אפשרויות "עובד אחראי" ל-p-select — לפי הצוות שנבחר */
  workerSelectOptions(team: string): { value: string; label: string }[] {
    return this.workerOptionsForTeam(team);
  }

  /** התאריך בפורמט ISO (YYYY-MM-DD) שמגיע מהטופס — כאובייקט Date ל-p-datepicker */
  readonly dueDate = computed<Date | null>(() => {
    const value = this.form()?.due ?? '';
    if (!value) return null;
    const d = new Date(`${value}T12:00:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  });

  /** תאריך עבר חסום בלוח השנה — כמו הבדיקה בטופס */
  readonly dueMinDate = computed<Date>(() => new Date(`${today()}T12:00:00`));

  /** המרת התאריך שנבחר בלוח השנה למחרוזת ISO — כמו שהטופס שומר */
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

  /** קטלוג המדדים לרשומת "מזהה נתון" — רשות: אם הטעינה נכשלה משאירים את הרשימה ריקה */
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

  /**
   * האם השדה אושר (קיבל ערך) על ידי המשתמש.
   * ברירת המחדל של הצוות והעדיפות אינה נחשבת "אושרה" — היא מוצגת בטקסט רגיל
   * עד שהמשתמש בוחר בה במפורש (כולל בחירה חוזרת של אותה ברירת מחדל),
   * כדי שיהיה ברור מה קבע המשתמש ומה נותר בברירת המחדל.
   */
  readonly touched = signal<ReadonlySet<keyof FormModel>>(new Set());

  /**
   * האם הגיע קלט חדש של המשתמש מאז פתיחת החלון.
   * קלט (או ערך שנבחר ברשימה) נחשב שינוי גם אם הוא זהה לברירת המחדל —
   * כל עוד לא הורץ Angular change detection מאז, כדי שפוקוס/לחיצה של
   * הפתיחה עצמה לא ייספרו.
   */
  private readonly dirty = signal(false);

  isFilled(key: keyof FormModel): boolean {
    const f = this.form();
    if (!f) return false;
    const value = f[key];
    return this.touched().has(key) && typeof value === 'string' && value.trim() !== '';
  }

  /**
   * סימון שדה כאושר — נקרא כאשר המשתמש בוחר בו (גם אם הערך זהה לברירת המחדל).
   * <select> אינו פולט change כשנבחרת אותה אפשרות שכבר מוצגת, ולכן "בחירה"
   * מזוהה לפי פתיחת הרשימה (pointerdown/focus/onShow).                */
  /** האם הרשימה נפתחה כבר (רק פעם אחת לכל פתיחה) */
  private readonly selectOpened = new Set<keyof FormModel>();
  /** האם ה-mousedown האחרון אירע ברשימה סגורה (פתיחתה הקודמת נרשמה או שהרשימה טרם נפתחה) */
  private readonly selectPressedClosed = new Set<keyof FormModel>();

  onSelectOpen(key: keyof FormModel): void {
    if (this.selectOpened.has(key)) return;
    this.selectOpened.add(key);
    this.markTouched(key);
  }

  /** pointerdown על השדה: מבדיל בין לחיצה שפותחת את הרשימה ללחיצה שבוחרת אפשרות */
  onSelectPointerDown(key: keyof FormModel): void {
    if (this.selectOpened.has(key)) this.selectPressedClosed.delete(key);
    else this.selectPressedClosed.add(key);
    this.onSelectOpen(key);
  }

  onSelectClosed(key: keyof FormModel): void {
    this.selectOpened.delete(key);
  }

  /** change של <select>: בוחרים אפשרות, ולכן זו בחירה מפורשת גם בערך זהה לברירת המחדל */
  onSelectChange(key: keyof FormModel, value: string): void {
    if (this.selectOpened.has(key) && !this.selectPressedClosed.has(key)) this.markDirty();
    this.selectPressedClosed.delete(key);
    this.onSelectClosed(key);
    if (key === 'team') {
      // לצוות יש לוגיקה ייעודית (איפוס העובד כשאינו שייך לצוות החדש)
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

/** סימון שמשתמש שינה — קוראים לזה מכל קלט מפורש */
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
    // בחירה מפורשת — גם כשהערך שווה לברירת המחדל — מסמנת את השדה כאושר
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
    // הצוות נבחר במפורש (גם אם זהה לברירת המחדל); העובד אופס לשיוך — לא "אושר"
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
    // ערך שנבחר או הוקלד — גם אם הוא שווה לברירת המחדל — הוא שינוי של המשתמש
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

    // שדות המקור הרשותיים — מגיעים מהטופס; ריק בטופס = אין שיוך (השדות ניתנים לניקוי)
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

    // סעיף 7.2.4 — אינדיקציית טעינה וכפתור חסום כל עוד הבקשה בדרך.
    // אין השהיה מלאכותית: הספינר נכבה עם תשובת השרת.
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
