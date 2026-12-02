import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges, inject,
         AfterViewChecked, ElementRef, ViewChild, ViewEncapsulation } from '@angular/core';
import { AbstractControl, FormBuilder, FormsModule, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DatePickerModule } from 'primeng/datepicker';
import { DialogModule } from 'primeng/dialog';
import { MultiSelectModule } from 'primeng/multiselect';
import { SelectModule } from 'primeng/select';
import { TooltipModule } from 'primeng/tooltip';
import { Subscription } from 'rxjs';
import {
  CalculationTypeChoice,
  CalculationTypeId,
  DataSource,
  DataSourceField,
  FilterCondition,
  FilterGroup,
  FilterLogic,
  FilterNode,
  FilterOperator,
  FilterValueOption,
  LookupOption,
  MetricDraft,
  PreviewResult
} from '../shared/models/data-definition.model';
import { DataDefinitionService } from '../shared/services/data-definition.service';
import { NotificationService } from '../shared/services/notification.service';
import { MetricFilterNodeDto, MetricListItemDto } from '../web-api-client';
import { PreviewCubeComponent } from '../preview-cube/preview-cube.component';
import { MetricCard } from '../shared/models/controlPanel/MetricCard';

const DEFAULT_DETAIL_FIELD_COUNT = 3;

const INCOMPLETE_FORM_MESSAGE = 'יש למלא את כל שדות החובה המסומנים ב-*';


// הודעות "השמירה נמשכה בלי תנאי הסינון" הוסרו: תנאי סינון אינם נשלחים עוד כעץ JSON

const DETAIL_FIELDS_REQUIRED_MESSAGE = 'יש לבחור לפחות שדה אחד להצגה בפירוט';

const DATE_RANGE_REQUIRED_MESSAGE = 'יש לבחור שני שדות תאריך שונים עבור טווח התקופה';


 
function atLeastOneItemValidator(control: AbstractControl): ValidationErrors | null {
  const value: unknown = control.value;
  return Array.isArray(value) && value.length > 0 ? null : { required: true };
}

const NO_GROUPING = 0;

const CALCULATION_DIRECT = 'DIRECT';
const CALCULATION_SUM = 'SUM';
const CALCULATION_COUNT = 'COUNT';

/** סוג המקור (CTRL_DataSources.SourceType) */
const SOURCE_TYPE_PROCEDURE = 'PROCEDURE';

/** סוג הפלט של המקור (CTRL_DataSources.OutputType) */
const OUTPUT_TYPE_ROWS = 'ROWS';

function isSumCalculationType(calculationTypeId: CalculationTypeId | null, options: LookupOption[]): boolean {
  if (calculationTypeId === null) {
    return false;
  }
  return options.find(option => Number(option.value) === calculationTypeId)?.isSum ?? false;
}

export type DateRangeMode = 'period' | 'range';

const DASHBOARD_PERIOD = 'DASHBOARD';

/** התווית של "לפי מסנן הלוח" — הערך DASHBOARD נשמר במסד כמו שהוא, רק התצוגה משתנה */
const DASHBOARD_PERIOD_LABEL = 'טווח תאריכים מהטבלה';

const LEGACY_LOOKUP_LABELS: Record<string, string> = {
  MONTH: 'חודש נוכחי',
  QUARTER: 'רבעון נוכחי',
  YEAR: 'שנה נוכחית'
};


/** מספר הרמות המרבי של קבוצות — שורש (1), תת-קבוצה (2), תת-קבוצה (3) */
const MAX_FILTER_DEPTH = 3;

/** תנאי עם אופרטור זה מחייב לפחות ערך אחד */
const MULTI_VALUE_OPERATORS = ['IN', 'NOT_IN'];

/** "ריק" / "אינו ריק" — מוצעים רק לשדה שיכול להיות ריק */
const NULL_OPERATORS = ['IS_NULL', 'IS_NOT_NULL'];

/** שדה שהקלט שלו בורר ערכים — ערכיו מ-CTRL_FilterValueLists */
const FILTER_INPUT_LIST = 'LIST';

/** השדות שהמשתמש ממלא — לחיווי ויזואלי של "מלא / ריק" */
type FormFieldName =
  | 'name'
  | 'sourceId'
  | 'cardSourceId'
  | 'dateRangeType'
  | 'dateFromFieldId'
  | 'dateToFieldId'
  | 'calculationTypeId'
  | 'sumFieldId'
  | 'groupFieldId';


@Component({
  selector: 'app-adding-new-data-entry',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    FormsModule,
    DialogModule,
    ButtonModule,
    SelectModule,
    MultiSelectModule,
    DatePickerModule,
    TooltipModule,
    PreviewCubeComponent
  ],
  templateUrl: './adding-new-data-entry.component.html',
  styleUrl: './adding-new-data-entry.component.scss',
  encapsulation: ViewEncapsulation.None
})
export class AddingNewDataEntryComponent implements OnChanges, OnDestroy, AfterViewChecked {
  private readonly fb = inject(FormBuilder);
  private readonly service = inject(DataDefinitionService);
  private readonly notifications = inject(NotificationService);
  private readonly subscriptions = new Subscription();

  private shouldScrollToPreview = false;

  @ViewChild('previewSection') private previewSection?: ElementRef<HTMLElement>;

  private previewSignature: string | null = null;

  @Input() visible = false;
  @Output() visibleChange = new EventEmitter<boolean>();

  @Input() metric: MetricListItemDto | null = null;

  @Output() saved = new EventEmitter<number>();

  rangeOptions: LookupOption[] = [];

  calculationTypeOptions: LookupOption[] = [];

  cardIcons: LookupOption[] = [];

  sources: LookupOption[] = [];
  selectedSource: DataSource | null = null;

  creationDate: Date | null = null;

  saving = false;

  previewResult: PreviewResult | null = null;

  previewing = false;

  dateRangeMode: DateRangeMode = 'period';

  readonly rangeModeOptions: Array<{ value: DateRangeMode; label: string }> = [
    { value: 'period', label: 'תקופה מוגדרת' },
    { value: 'range', label: 'טווח תאריכים' }
  ];

  get isRangeModeEnabled(): boolean {
    return this.canChooseRange;
  }

  get rangeModeChoices(): Array<{ value: DateRangeMode; label: string }> {
    return this.rangeModeOptions;
  }

  private lastSourceId: string | null = null;

  private sourceRequest?: Subscription;

  private editingMetricId: number | null = null;

  private editingRowVersion: string | null = null;

  /** אופרטורי הסינון — נטענים מ-CTRL_FilterOperators */
  filterOperators: FilterOperator[] = [];

  filterRoot: FilterGroup | null = null;

  /**
   * ערכי הבורר של שדות סינון מסוג LIST, לפי FieldID.
   * נטענים רק כשנבחר שדה כזה, ונשמרים עד איפוס הטופס.
   */
  private readonly filterValueOptions = new Map<number, FilterValueOption[]>();

  /** השדות שהרשימה שלהם נטענה או שהטעינה שלהם החלה — כדי לא לחזור עליה בכל רינדור */
  private readonly filterValueLoads = new Set<number>();

 
  private pendingEditMetric: MetricListItemDto | null = null;

  readonly form = this.fb.group({
    name: this.fb.control<string>('', { nonNullable: true, validators: [Validators.required] }),
    // המזהה נשמר כמחרוזת, בהתאמה ל-optionValue של p-select ול-LookupOption.value
    sourceId: this.fb.control<string | null>(null, { validators: [Validators.required] }),

    cardSourceId: this.fb.control<string | null>(null),

    iconCode: this.fb.control<string | null>(null),
    // ריק = נבחר טווח תאריכים מפורש; במצב תקופה החובה נאכפת דרך applyPeriodRequirement
    dateRangeType: this.fb.control<string | null>(null),

    // שני שדות התאריך של הטווח המפורש (רק כש-dateRangeType ריק)
    dateFromFieldId: this.fb.control<number | null>(null),
    dateToFieldId: this.fb.control<number | null>(null),
    // ה-ID של סוג החישוב מ-CTRL_CalculationTypes — נשמר כמספר כדי להתאים ל-optionValue
    calculationTypeId: this.fb.control<CalculationTypeId | null>(null, { validators: [Validators.required] }),
    sumFieldId: this.fb.control<number | null>(null, { validators: [Validators.required] }),
    groupFieldId: this.fb.control<number | null>(null),
    // לפחות שדה פירוט אחד — השרת דוחה רשימה ריקה, ולכן הטופס חוסם זאת מראש
    detailFieldIds: this.fb.control<number[]>([], {
      nonNullable: true,
      validators: [atLeastOneItemValidator]
    }),
    /** "הצגת הנתון במערכת הניהול והבקרה" — מסומן כברירת מחדל */
    displayInDashboard: this.fb.control<boolean>(true, { nonNullable: true })
  });

  /** האם הדיאלוג במצב עריכה של נתון קיים */
  get isEditing(): boolean {
    return this.editingMetricId !== null;
  }
  /** הסתרת התצוגה המקדימה — מחזיר את הדיאלוג למצב "לפני לחיצה" */
  clearPreview(): void {
    this.previewResult = null;
    this.previewSignature = null;
  }

  /** ההגדרות שמהן נבנית התצוגה — שינוי באחת מהן מייתר תצוגה קיימת */
  private buildPreviewSignature(): string {
    const v = this.form.getRawValue();
    return JSON.stringify([
      v.name,
      v.sourceId,
      v.iconCode,
      v.cardSourceId,
      v.dateRangeType,
      v.dateFromFieldId,
      v.dateToFieldId,
      v.calculationTypeId,
      v.sumFieldId,
      v.groupFieldId,
      v.detailFieldIds,
      v.displayInDashboard,
      this.dateRangeMode,
      this.filterRoot
    ]);
  }

  /** שדה בטופס השתנה — תצוגה שהופקה מהגדרות אחרות אינה עדכנית */
  private watchPreviewInvalidation(): void {
    this.subscriptions.add(
      this.form.valueChanges.subscribe(() => {
        if (this.previewResult !== null && this.previewSignature !== this.buildPreviewSignature()) {
          this.clearPreview();
        }
      })
    );
  }

  /**
   * תצוגה מקדימה — שולח את ההגדרות הנוכחיות לשרת ומציג את התוצאה.
   * אינה דורשת טופס תקין: תנאי סינון חסרים נשמטים, כמו בשמירה.
   */
  preview(): void {
    if (this.isRangeModeInvalid) {
      this.form.controls.dateFromFieldId.markAsTouched();
      this.form.controls.dateToFieldId.markAsTouched();
      this.notifications.error(DATE_RANGE_REQUIRED_MESSAGE);
      return;
    }

    this.shouldScrollToPreview = true;
    this.previewing = true;
    this.subscriptions.add(
      this.service.preview(this.buildDraft()).subscribe({
        next: result => {
          this.previewing = false;
          this.previewResult = result;
          // החתימה נרשמת אחרי שחזרה התשובה — שינוי שיקרה בינתיים יציג תצוגה לא עדכנית
          this.previewSignature = this.buildPreviewSignature();
        },
        error: (error: unknown) => {
          this.previewing = false;
          this.previewResult = null;
          this.notifications.errorFromServer(error, 'הפקת התצוגה המקדימה נכשלה');
        }
      })
    );
  }

  /** גלילת הדיאלוג אל הקובייה — אחרי שהתצוגה המקדימה נוספה ל-DOM */
  ngAfterViewChecked(): void {
    if (!this.shouldScrollToPreview || !this.previewSection) {
      return;
    }
    this.shouldScrollToPreview = false;
    this.previewSection.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** כותרת הדיאלוג — משתנה לפי המצב */
  get dialogTitle(): string {
    return this.isEditing ? 'עריכת נתון קיים' : 'יצירת נתון חדש';
  }

  /** כותרת בתוך גוף הדיאלוג — מתעדכנת ב-ngOnChanges בזמן פתיחה/עריכה */
  headerTitle = '';

  /** האם להציג את שורת הכותרת — מתעדכן ב-ngOnChanges */
  headerVisible = false;

  /** תווית כפתור השמירה — "עדכון" בעריכה, "שמירת נתון" ביצירה */
  get saveLabel(): string {
    return this.isEditing ? 'עדכון נתון' : 'שמירת נתון';
  }

  get isSummaryVisible(): boolean {
    return this.isSumCalculationType(this.toCalculationTypeId(this.form.controls.calculationTypeId.value));
  }

  /**
   * האם הבחירה הנוכחית של סוג החישוב היא SUM — לפי הקוד מהקטלוג, לא לפי התווית.
   * לפני שהרשימה נטענת אין קוד; אז נעזרים במזהה השמור (pendingEditMetric),
   * אחרת שדה הסיכום היה נעלם בעריכה עד סוף טעינת הרשימה.
   */
  private isSumCalculationType(calculationTypeId: CalculationTypeId | null): boolean {
    const code = this.calculationTypeCode(calculationTypeId);
    if (code !== null) {
      return code === CALCULATION_SUM;
    }

    // הרשימה ריקה — אין קוד. מזהים לפי הערך השמור בלבד
    const stored = this.pendingEditMetric?.calculationTypeId ?? null;
    return stored !== null
      && calculationTypeId !== null
      && Number(stored) === calculationTypeId
      && this.codeFromLabel(this.pendingEditMetric?.calculationType) === CALCULATION_SUM;
  }

  /** המזהה של סוג החישוב SUM מתוך הרשימה — null כשהרשימה טרם נטענה */
  private sumCalculationTypeId(): CalculationTypeId | null {
    const option = this.calculationTypeOptions.find(item => item.code === CALCULATION_SUM);
    return option ? Number(option.value) : null;
  }

  /** הקוד הקנוני (COUNT / SUM / DIRECT) של סוג החישוב שנבחר */
  private calculationTypeCode(calculationTypeId: CalculationTypeId | null): string | null {
    if (calculationTypeId === null) {
      return null;
    }
    return this.calculationTypeOptions.find(option => Number(option.value) === calculationTypeId)?.code
      ?? null;
  }

  /** טווח תאריכים אפשרי כשיש למקור לפחות שדה תאריך אחד — הטווח הוא מהמוקדם למאוחר באותה עמודה */
  get canChooseRange(): boolean {
    return this.createdDateFieldId !== null;
  }

  /**
   * מקור פרוצדורה — אין בחירת סוג חישוב בטופס: DIRECT נשמר מאחורי הקלעים.
   * מקור טבלה — הבחירה מוגבלת ל-SUM / COUNT.
   */
  get calculationTypeChoices(): CalculationTypeChoice[] {
    const current = this.form.controls.calculationTypeId.value;
    const choices = this.calculationTypeOptions.filter(option =>
      option.code === CALCULATION_COUNT
      || option.code === CALCULATION_SUM
      || Number(option.value) === current);

    if (choices.length > 0 || current === null) {
      return choices.map(option => ({ ...option, value: Number(option.value) }));
    }

    // הרשימה מהשרת טרם הגיעה (או שהערך אינו בה) — הערך השמור מוצג
    // כאופציה זמנית, כדי שהשדה לא ייפתח ריק. עם הגעת הרשימה הוא מוחלף.
    const label = this.labelOf(this.calculationTypeOptions, String(current))
      || (this.pendingEditMetric?.calculationType ?? '');
    const code = this.calculationTypeCode(current) ?? this.codeFromLabel(label) ?? CALCULATION_DIRECT;

    return [{ value: current, label: label || String(current), code }];
  }

  /** האם להציג את שדה "סוג חישוב" — מקור טבלה בלבד (פרוצדורה: DIRECT מאחורי הקלעים) */
  get isCalculationTypeVisible(): boolean {
    return this.isCalculationTypeVisibleFor(this.selectedSource);
  }

  private isCalculationTypeVisibleFor(source: DataSource | null): boolean {
    return source !== null && this.isRowsSourceOf(source) && !this.isProcedureSourceOf(source);
  }

  get isRowsSource(): boolean {
    return this.isRowsSourceOf(this.selectedSource);
  }

  private isRowsSourceOf(source: DataSource | null): boolean {
    return (source?.outputType ?? '').trim().toUpperCase() === OUTPUT_TYPE_ROWS;
  }

  get isProcedureSource(): boolean {
    return this.isProcedureSourceOf(this.selectedSource);
  }

  private isProcedureSourceOf(source: DataSource | null): boolean {
    return (source?.sourceType ?? '').trim().toUpperCase() === SOURCE_TYPE_PROCEDURE;
  }

  /** תווית סוג המקור — מוצגת לצד שם המקור בטופס */
  get sourceTypeLabel(): string {
    switch (this.selectedSource?.sourceType) {
      case 'TABLE':
        return 'טבלה';
      case SOURCE_TYPE_PROCEDURE:
        return 'פרוצדורה';
      default:
        return '';
    }
  }

  /** שדה התאריך של התקופה — CreatedDate, שקיים בכל מקור */
  createdDateFieldId: number | null = null;

  /** שדה התאריך הנוסף (UpdatedDate) — יחד עם CreatedDate מאפשר טווח תאריכים */
  secondaryDateFieldId: number | null = null;

  /** שדה התאריך שעל פיו נקבעת התקופה — כל שדות התאריך של המקור ניתנים לבחירה */
  periodDateFieldId: number | null = null;

  /** כל שדות התאריך של המקור — הבורר מציג את כולם, גם כשיש רק שדה אחד */
  get periodDateFieldOptions(): DataSourceFieldOption[] {
    return (this.selectedSource?.fields ?? []).filter(field => isDateType(field.dataType));
  }

  /** בחירת שדה התאריך של התקופה — במצב טווח השדה נקבע מחדש בשני הקצוות */
  onPeriodDateFieldChange(fieldId: number | null): void {
    this.periodDateFieldId = fieldId ?? null;

    if (this.dateRangeMode === 'range') {
      this.form.controls.dateFromFieldId.setValue(this.periodDateFieldId);
      this.form.controls.dateToFieldId.setValue(this.periodDateFieldId);
    }

    this.applyPeriodRequirement();
  }

  /** שדות התאריך של הטווח הישן (שני קצוות שונים) — נשמר לתאימות נתונים קיימים */
  get dateFieldOptions(): DataSourceFieldOption[] {
    const fields = this.selectedSource?.fields ?? [];
    return [
      ...fields.filter(field => field.fieldId === this.createdDateFieldId),
      ...fields.filter(field => field.fieldId === this.secondaryDateFieldId)
    ];
  }

  /** קבע את שדות התאריך של המקור — פעם אחת בכל טעינת מקור */
  private resolveDateFields(): void {
    const fields = this.selectedSource?.fields ?? [];
    const catalogId = this.selectedSource?.dateFieldId;
    const primary =
      (catalogId != null && fields.some(field => field.fieldId === catalogId)
        ? catalogId
        : fields.find(field => isCreatedDateName(field.fieldName))?.fieldId) ?? null;

    this.createdDateFieldId = primary;
    this.secondaryDateFieldId =
      fields.find(field => field.fieldId !== primary && isDateType(field.dataType))?.fieldId ?? null;
    // ברירת המחדל של התקופה: השדה שנקבע כמשדה התאריך של המקור
    this.periodDateFieldId = primary;
  }

  /** במצב טווח חייב להיות שדה תאריך אחד — ממנו הטווח נקבע, מהמוקדם למאוחר */
  get isRangeFieldsInvalid(): boolean {
    if (this.dateRangeMode !== 'range') {
      return false;
    }
    return this.periodDateFieldId === null
      || this.form.controls.dateFromFieldId.value === null
      || this.form.controls.dateToFieldId.value === null;
  }

 
  get isRangeModeInvalid(): boolean {
    if (this.dateRangeMode === 'range') {
      return this.isRangeFieldsInvalid;
    }
    return !this.form.controls.dateRangeType.value;
  }

  /** האם לחצן "תצוגה מקדימה" פעיל — רק כשכל השדות המסומנים ב-* מלאים */
  get isPreviewEnabled(): boolean {
    const c = this.form.controls;
    const requiredFilled =
      c.name.valid &&
      c.sourceId.valid &&
      (!this.isCalculationTypeVisible || c.calculationTypeId.valid) &&
      (!this.isSummaryVisible || c.sumFieldId.valid);

    return requiredFilled && !this.isRangeModeInvalid;
  }

  get periodOptions(): LookupOption[] {
    // "לפי מסנן הלוח" נגזר משדה התאריך של המקור — בלי שדה תאריך אין לו משמעות
    const options = (this.isDateSource
      ? this.rangeOptions
      : this.rangeOptions.filter(option => option.value !== DASHBOARD_PERIOD)
    ).map(option => option.value === DASHBOARD_PERIOD
      ? { ...option, label: DASHBOARD_PERIOD_LABEL }
      : option);
    const current = this.form.controls.dateRangeType.value;

    // לפני שהרשימה נטענה — אין מה להציג; ברירת המחדל תיבחר ברגע שהרשימה תגיע
    if (options.length === 0) {
      return [];
    }

    // תקופה היסטורית שאינה ברשימה (BOARD_FILTER / MONTH וכו') — מוצגת בתוויתה
    // כדי שהעריכה לא תיראה ריקה
    if (current && !options.some(option => option.value === current)) {
      return [...options, { value: current, label: this.labelOf(options, current) }];
    }

    return options;
  }

  /** מעבר בין "תקופה מוגדרת" ל"טווח תאריכים" — מנקה את הצד שלא בשימוש */
  onRangeModeChange(mode: DateRangeMode | null): void {
    // המצב ננעל ל"תקופה מוגדרת" כשאין למקור שדה תאריך
    this.dateRangeMode = mode === 'range' && this.canChooseRange ? 'range' : 'period';

    if (this.dateRangeMode === 'range') {
      // הטווח הוא מהמוקדם למאוחר באותה עמודה — שני הקצוות מקבלים את השדה שנבחר
      this.form.controls.dateFromFieldId.setValue(this.periodDateFieldId);
      this.form.controls.dateToFieldId.setValue(this.periodDateFieldId);
      this.form.controls.dateRangeType.setValue(null);
      this.applyPeriodRequirement();
      return;
    }

    this.form.controls.dateFromFieldId.setValue(null);
    this.form.controls.dateToFieldId.setValue(null);
    this.form.controls.dateRangeType.setValue(null);
    this.applyPeriodRequirement();
  }

  private isDirectCalculationType(calculationTypeId: CalculationTypeId | null): boolean {
    return this.calculationTypeCode(calculationTypeId) === CALCULATION_DIRECT;
  }


  /**
   * סוג החישוב כשאין למשתמש בחירה: מקור ערך יחיד / פרוצדורה נשמרים כ-DIRECT.
   * מקור טבלה שמחזיר שורות מקבל null — השדה נשאר ריק עד שהמשתמש יבחר.
   */
  private calculationTypeIdForSource(source: DataSource | null = this.selectedSource): CalculationTypeId | null {
    if (source !== null && this.isCalculationTypeVisibleFor(source)) {
      return null;
    }

    const direct = this.calculationTypeOptions.find(option => option.code === CALCULATION_DIRECT);
    return direct ? Number(direct.value) : null;
  }

  /** שדות הפירוט — מתוך השדות שהוגדרו במקור הנבחר, ורק אלה שסומנו לתצוגה (IsVisible) */
  get detailFieldOptions(): DataSourceFieldOption[] {
    return (this.selectedSource?.fields ?? []).filter(field => field.isVisible);
  }


  /** רק שדות שמסומנים כניתנים לסיכום יכולים לשמש לסיכום */
  get summaryFields(): DataSourceFieldOption[] {
    return this.selectedSource ? this.selectedSource.fields.filter(f => f.isSummable) : [];
  }

  get groupByOptions(): Array<{ fieldId: number; label: string }> {
    const fields = this.selectedSource ? this.selectedSource.fields.filter(f => f.isGroupable) : [];
    return [{ fieldId: NO_GROUPING, label: 'ללא קיבוץ' }, ...fields.map(f => ({ fieldId: f.fieldId, label: f.label }))];
  }

  /** האם במקור הנבחר סומן לפחות שדה אחד לקיבוץ (IsGroupable) */
  get hasGroupableFields(): boolean {
    return (this.selectedSource?.fields ?? []).some(field => field.isGroupable);
  }

  // --- הצגה דינמית: כל שדה מוצג רק כשהבחירות הופכות אותו רלוונטי ---

  /** "אופן הגדרת התקופה" — רק במקור עם שדה תאריך */
  get showRangeModeField(): boolean {
    return this.isDateSource && this.canChooseRange;
  }

  /** "תקופת חישוב" — רק במצב תקופה מוגדרת */
  get showPeriodField(): boolean {
    return this.isDateSource && this.dateRangeMode === 'period';
  }

  /** הסבר קצר במצב טווח — העמודה נבחרת בשדה "שדה תאריך" שלמעלה */
  get showDateRangeFields(): boolean {
    return this.showRangeModeField && this.dateRangeMode === 'range';
  }

  /**
   * מקור עם שדה תאריך. בנוסף לשורות — טבלת ערך יחיד (SCALAR) יכולה גם היא
   * להסתנן לפי טווח תאריכים, ולכן אין להגביל את שדות התאריך למקור ROWS בלבד.
   */
  private get isDateSource(): boolean {
    return this.selectedSource !== null && this.createdDateFieldId !== null;
  }

  /** "סיכום" — רק בחישוב SUM */
  get showSumField(): boolean {
    return this.isSummaryVisible;
  }

  /** "קיבוץ לפי" — רק במקור שורות שיש בו שדה לקיבוץ */
  get showGroupField(): boolean {
    return this.isRowsSource && this.hasGroupableFields;
  }

  /** שם הנתון כפי שהוזן — לתצוגה המקדימה */
  get draftName(): string {
    return this.form.controls.name.value.trim();
  }

  /** כרטיס התצוגה המקדימה — בנוי מערכי הטופס */
  get previewCard(): MetricCard {
    const icon = this.cardIcons.find(o => o.value === this.form.controls.cardSourceId.value)?.icon ?? '';
    const typeId = this.form.controls.calculationTypeId.value;

    return {
      key: 'preview',
      title: this.draftName || 'ללא שם',
      icon,
      value: String(this.previewResult?.total ?? 0),
      source: this.selectedSource?.label ?? '',
      // אותו זיהוי SUM של buildDraft — כדי שלא יהיו שני כללים שונים
      calcType: isSumCalculationType(typeId, this.calculationTypeOptions) ? 'SUM' : 'COUNT',
      // הסימן מהתווית של סוג החישוב: "סכימת ערכי שדה (SUM  )" → לא מספיק.
      // הכי בטוח — לפי המצב, כמו שדה sumField
      signType: isSumCalculationType(typeId, this.calculationTypeOptions) ? '₪' : '',
      hasComparison: false,
      status: 'ok',
      updated: true
    };
  }

  /** תווית עברית לשורה שנבחרה ברשימה נפתחת (הערך עצמו נשמר כמו שהוא) */
  labelOf(options: LookupOption[], code: string | null): string {
    if (code == null) {
      return '';
    }
    return options.find(option => option.value === code)?.label
      ?? LEGACY_LOOKUP_LABELS[code]
      ?? code;
  }

  /** התווית של תקופת החישוב שנבחרה — לתצוגה בתוך השדה */
  get dateRangeLabel(): string {
    const value = this.form.controls.dateRangeType.value;
    return value === DASHBOARD_PERIOD
      ? DASHBOARD_PERIOD_LABEL
      : this.labelOf(this.rangeOptions, value);
  }

  get cardIconLabel(): string {
    return this.labelOf(this.cardIcons, this.form.controls.cardSourceId.value);
  }

  /** התווית של סוג החישוב שנבחר — לתצוגה בתוך השדה */
  get calculationTypeLabel(): string {
    return this.labelOf(this.calculationTypeOptions, String(this.form.controls.calculationTypeId.value ?? ''));
  }

  /** מקור ערך יחיד — סוג החישוב קבוע ל-DIRECT, ואין שדה לבחירה */
  get calculationTypeLockedLabel(): string {
    const direct = this.calculationTypeOptions.find(option => option.code === CALCULATION_DIRECT);
    return direct ? this.labelOf(this.calculationTypeOptions, direct.value) : '';
  }

  /** כל שדות הפירוט מסומנים — לשימוש עתידי */
  get allDetailFieldsSelected(): boolean {
    const options = this.detailFieldOptions;
    return options.length > 0 && this.form.controls.detailFieldIds.value.length === options.length;
  }

  get someDetailFieldsSelected(): boolean {
    const count = this.form.controls.detailFieldIds.value.length;
    return count > 0 && count < this.detailFieldOptions.length;
  }

 
  detailInputId(fieldId: number): string {
    return `detail-field-${fieldId}`;
  }

  /** האם השדה מסומן — קובע את [checked] של ה-input המקורי */
  isDetailFieldSelected(fieldId: number): boolean {
    return this.form.controls.detailFieldIds.value.includes(fieldId);
  }

  toggleDetailField(fieldId: number): void {
    const control = this.form.controls.detailFieldIds;
    const current = control.value;
    const next = current.includes(fieldId)
      ? current.filter(id => id !== fieldId)
      : [...current, fieldId];

    control.setValue(next);

    control.markAsDirty();
    control.markAsTouched();
  }

  /** הקליק על הטקסט של "הצגת הנתון" מהפך את הסימון — כמו לחיצה על הריבוע */
  toggleDisplayInDashboard(): void {
    const control = this.form.controls.displayInDashboard;
    control.setValue(!control.value);
    control.markAsDirty();
  }

  /** "בחר הכל": מסמן את כולם, או מבטל את כולם אם כבר הכל מסומן */
  toggleAllDetailFields(): void {
    const ids = this.allDetailFieldsSelected
      ? []
      : this.detailFieldOptions.map(field => field.fieldId);
    this.form.controls.detailFieldIds.setValue(ids);
  }

  constructor() {
    // תאריך היצירה — נטען מהשרת ברקע, ובינתיים השדה ריק
    this.subscriptions.add(
      this.service.getCurrentDate().subscribe({ next: date => (this.creationDate = date) })
    );
    this.loadLookups();
    // הרשימות והמנויים מוכנים לפני שבוחרים ברירת מחדל — אחרת הבחירה לא נרשמת
    this.watchSourceChanges();
    this.watchCardSourceChanges();
    this.watchCalculationTypeChanges();
    this.watchPreviewInvalidation();
    // טעינת המקורות קובעת את ברירת המחדל של "מקור נתונים" — אחרי שהמנוי כבר קיים
    this.loadSources();
  }

  ngOnChanges(changes: SimpleChanges): void {
    // פתיחה מחדש של הדיאלוג = טופס נקי, ללא שינויים שלא נשמרו
    if (changes['visible']?.currentValue === true) {
      this.resetForm();
      this.startMode(this.metric);
    } else if (changes['visible']?.currentValue === false) {
      // סגירת הדיאלוג — התצוגה המקדימה אינה נשמרת לפתיחה הבאה
      this.clearPreview();
    } else if (changes['metric']) {
      // הנתון שנערך הוחלף בזמן שהדיאלוג פתוח — ממלאים מחדש
      this.setEditingMetric(this.metric);
      this.tryApplyEditValues();
    }

    // בכל מקרה — הכותרת שמוצגת בתוך הדיאלוג נגזרת מן המצב שקבענו עכשיו.
    // p-dialog לא מרנדר מחדש את תוכן ההצהרה בכל שינוי, לכן הכותרת מגיעה
    // משדות מחלקה שמתעדכנים כאן ולא ישירות מן ה-getters.
    if (changes['visible'] || changes['metric']) {
      this.headerTitle = this.dialogTitle;
      this.headerVisible = this.visible;
    }
  }

  /**
   * קובע את הנתון הנערך — המזהה וה-RowVersion.
   * null = יצירת נתון חדש.
   */
  private setEditingMetric(metric: MetricListItemDto | null): void {
    this.editingMetricId = metric?.metricId ?? null;
    this.editingRowVersion = metric?.rowVersion ?? null;
    this.pendingEditMetric = this.isEditing ? metric : null;
  }

  /** קובע את מצב הפתיחה: יצירת נתון חדש, או עריכת נתון שנבחר */
  private startMode(metric: MetricListItemDto | null): void {
    this.setEditingMetric(metric);

    // הרשימות עשויות להיטען לפני שנוספו שורות חדשות — בטעינה מחדש יימצא הערך השמור
    this.reloadLookups();
    this.tryApplyEditValues();
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  /** טוען את תקופות החישוב וקובע את ברירת המחדל לפי מה שחוזר מהשרת */
  private loadLookups(forceReload = false): void {
    this.subscriptions.add(
      this.service.getCalculationPeriods(forceReload).subscribe({
        next: periods => {
          this.rangeOptions = periods;
          // ערכי העריכה ממתינים לרשימה הזו (תקופת החישוב נבחרת מה-Value שבה)
          this.tryApplyEditValues();
        },
        error: (error: unknown) => this.notifications.errorFromServer(error, 'טעינת תקופות החישוב נכשלה')
      })
    );

    this.subscriptions.add(
      this.service.getCardIcons(forceReload).subscribe({
        next: icons => {
          this.cardIcons = icons;
          this.tryApplyEditValues();
        },
        error: (error: unknown) => this.notifications.errorFromServer(error, 'טעינת סמלי הכרטיס נכשלה')
      })
    );

    this.subscriptions.add(
      this.service.getCalculationTypes().subscribe({
        next: types => {
          this.calculationTypeOptions = types;
          // העריכה מכילה ערך שלא נמצא ברשימה (למשל TreasureTypeId שאינו ב-CTRL_CalculationTypes)
          // זוכה לאפשרות סינתטית — כדי שהשדה לא ייפתח ריק
          this.ensureCalculationTypeOption(this.pendingEditMetric?.calculationTypeId, this.pendingEditMetric?.calculationType);
          // רק בעריכה — הערך השמור מהמסד. יצירת נתון חדש מתחילה בלי סוג חישוב:
          // אין ברירת מחדל, והשדה נשאר ריק עד שהמשתמש בוחר (מקור ערך יחיד/פרוצדורה
          // מקבל DIRECT בנפרד, כי שם אין בחירה למשתמש).
          this.applyCalculationType(this.isEditing
            ? this.toCalculationTypeId(this.pendingEditMetric?.calculationTypeId)
            : this.calculationTypeIdForSource());
          this.tryApplyEditValues();
        },
        error: (error: unknown) => this.notifications.errorFromServer(error, 'טעינת סוגי החישוב נכשלה')
      })
    );

    this.subscriptions.add(
      this.service.getFilterOperators().subscribe({
        next: operators => {
          this.filterOperators = operators;
          // תנאי שנטענו לפני שהאופרטורים הגיעו מוצגים כעת בתוויותיהם
          this.filterRoot = cloneFilterNode(this.filterRoot) as FilterGroup | null;
        },
        error: (error: unknown) => this.notifications.errorFromServer(error, 'טעינת אופרטורי הסינון נכשלה')
      })
    );
  }

  /** טעינה מחדש של הרשימות — בדיאלוג העריכה, כדי שהערכים השמורים יימצאו בהן */
  private reloadLookups(): void {
    if (!this.isEditing) {
      return;
    }
    this.loadLookups(true);
    this.loadSources(true);
  }

  /**
   * "סמל כרטיס" הוא בחירה עצמאית מרשימת CTRL_ICON,
   * והערך הנבחר הוא ה-IconCode שנשמר ב-CTRL_Metrics.IconCode.
   */
  private watchCardSourceChanges(): void {
    this.subscriptions.add(
      this.form.controls.cardSourceId.valueChanges.subscribe(iconCode => {
        // emitEvent: false — iconCode הוא ערך נגזר, לא קלט של המשתמש (מונע לולאה)
        this.form.controls.iconCode.setValue(iconCode, { emitEvent: false });
      })
    );
  }

  /** תקופת החישוב נדרשת רק במצב "תקופה מוגדרת" — בטווח תאריכים היא ריקה בכוונה */
  private applyPeriodRequirement(): void {
    const control = this.form.controls.dateRangeType;
    if (this.dateRangeMode === 'period' && this.showRangeModeField) {
      control.setValidators([Validators.required]);
    } else {
      control.clearValidators();
    }
    control.updateValueAndValidity({ emitEvent: false });
  }

  private loadSources(forceReload = false): void {
    this.subscriptions.add(
      this.service.getSources(forceReload).subscribe({
        next: sources => {
          this.sources = sources;
          this.selectDefaultSource();
          this.tryApplyEditValues();
        },
        error: (error: unknown) => this.notifications.errorFromServer(error, 'טעינת מקורות הנתונים נכשלה')
      })
    );
  }

  private selectDefaultSource(): void {
    // בעריכה המקור נקבע מ-tryApplyEditValues; בחירת ברירת מחדל כאן הייתה
    // דורסת את המקור השמור אם הרשימות חוזרות בסדר אחר
    if (this.pendingEditMetric !== null) {
      return;
    }
    if (this.sources.length === 0 || this.form.controls.sourceId.value !== null) {
      return;
    }
    // הערך נשמר כמחרוזת כמו שהוא — p-select משווה אותו ל-optionValue של השורה
    this.form.controls.sourceId.setValue(this.sources[0].value);
  }

  /**
   * טוען את שדות המקור כשהערך בטופס זהה למזהה המבוקש, ולכן valueChanges לא ירה.
   * בלי זה selectedSource נשאר null והשדות התלויים במקור אינם מרונדרים.
   */
  private ensureSourceLoaded(sourceId: number): void {
    if (this.sourceRequest && !this.sourceRequest.closed) {
      return;
    }

    this.sourceRequest = this.service.getSourceFields(sourceId).subscribe({
      next: source => {
        this.selectedSource = source;
        this.resolveDateFields();
        this.applyDefaultsAfterSourceSelected(source);
        this.tryApplyEditValues();
      },
      error: (error: unknown) => this.notifications.errorFromServer(error, 'טעינת שדות המקור נכשלה')
    });
  }

 
  private watchSourceChanges(): void {
    this.subscriptions.add(
      this.form.controls.sourceId.valueChanges.subscribe(sourceId => {
        const changed = sourceId !== this.lastSourceId;
        this.lastSourceId = sourceId;

        if (!changed) {
          return;
        }

        this.selectedSource = null;
        this.createdDateFieldId = null;
        this.secondaryDateFieldId = null;
        this.periodDateFieldId = null;
        this.resetDependentFields();
        if (sourceId === null) {
          return;
        }

        this.sourceRequest?.unsubscribe();
        this.sourceRequest = // המזהה בטופס הוא מחרוזת; הנתיב בשרת מצפה למספר
          this.service.getSourceFields(Number(sourceId)).subscribe({
            next: source => {
              this.selectedSource = source;
              this.resolveDateFields();
              this.applyDefaultsAfterSourceSelected(source);
              // שדות הפירוט והסיכום נבחרים מתוך שדות המקור — רק עכשיו אפשר להשלים את העריכה
              this.tryApplyEditValues();
            },
            error: (error: unknown) => this.notifications.errorFromServer(error, 'טעינת שדות המקור נכשלה')
          });
      })
    );
  }

  /**
   * שדה התקופה של נתון שנשמר — הערך שנשמר בנתון עצמו (dateFieldId).
   * נתון ישן שלא נשמר לו שדה (או שדה שנמחק מאז) נופל לברירת המחדל של המקור.
   */
  private resolveStoredPeriodField(storedFieldId: number | null): number | null {
    const fields = this.selectedSource?.fields ?? [];
    const exists = (fieldId: number | null): fieldId is number =>
      fieldId !== null && fields.some(field => field.fieldId === fieldId);
    return exists(storedFieldId)
      ? storedFieldId
      : exists(this.createdDateFieldId) ? this.createdDateFieldId : this.periodDateFieldId;
  }

  /** SUM מחייב בחירת שדה סיכום; COUNT מסתיר אותו */
  private watchCalculationTypeChanges(): void {
    this.subscriptions.add(
      this.form.controls.calculationTypeId.valueChanges.subscribe(type => {
        this.applyCalculationType(type);
      })
    );
  }

  /**
   * החזרת סוג החישוב השמור, אחרי שסוג החישוב נקבע סופית (לפי הרשימה ולפי המקור).
   * חובה אחרי כל applyCalculationType בקליטת נתון קיים: אם ה-SUM קיים ברשימה,
   * applyCalculationType מנקה את שדה הסיכום — והערך השמור חייב לחזור.
   * רק SUM עם ערך שמור מחייב שדה סיכום; כל סוג אחר משאיר את השדה ריק.
   */
  private restoreStoredSumField(typeId: CalculationTypeId | null, storedSumFieldId: number | null | undefined): void {
    if (storedSumFieldId == null || !this.isSumCalculationType(typeId)) {
      return;
    }

    // הסיכום חייב להיות שדה של המקור שנבחר — ערך שאינו ברשימה אינו מוצג
    const exists = (this.selectedSource?.fields ?? []).some(field => field.fieldId === storedSumFieldId);
    if (exists) {
      this.form.controls.sumFieldId.setValue(storedSumFieldId, { emitEvent: false });
    }
  }


  
  private applyDefaultsAfterSourceSelected(source: DataSource): void {
    // בעריכה — שדות הפירוט והסיכום מגיעים מהנתון השמור, לא מברירת המחדל של "נתון חדש"
    const edit = this.pendingEditMetric;

    if (edit) {
      // null ב-dateRangeValue = הנתון הוגדר בטווח תאריכים מפורש.
      // מקור שאין בו שדה תאריך אינו מציג טווח, ולכן נשאר על תקופה מוגדרת
      this.dateRangeMode = edit.dateRangeValue === null && this.canChooseRange ? 'range' : 'period';
      // השדה שנשמר בנתון; נתון ישן או שדה שנמחק — ברירת המחדל של המקור
      this.periodDateFieldId = this.resolveStoredPeriodField(edit.dateFieldId ?? null);
      this.form.patchValue({
        // התקופה השמורה מוצגת כפי שהיא; DASHBOARD הוא הערך התקין של "לפי מסנן לוח הבקרה"
        dateRangeType: this.dateRangeMode === 'period' ? edit.dateRangeValue ?? null : null,
        dateFromFieldId: this.dateRangeMode === 'range' ? this.periodDateFieldId : null,
        dateToFieldId: this.dateRangeMode === 'range' ? this.periodDateFieldId : null,
        groupFieldId: edit.groupFieldId ?? NO_GROUPING,
        sumFieldId: edit.sumFieldId ?? null,
        detailFieldIds: (edit.detailFieldIds ?? []).filter(fieldId =>
          source.fields.some(field => field.fieldId === fieldId))
      });
      this.applyPeriodRequirement();
    } else {
      // מקור עם פחות משני שדות תאריך לא מאפשר טווח מפורש — נשארים על תקופה מוגדרת
      if (!this.canChooseRange) {
        this.dateRangeMode = 'period';
      }
      this.form.patchValue({
        // נתון חדש נפתח על "לפי מסנן הלוח" — רק כשהמקור מחזיק שדה תאריך;
        // במקור בלי שדה תאריך התקופה אינה רלוונטית ונשארת ריקה
        dateRangeType: this.isDateSource ? DASHBOARD_PERIOD : null,
        dateFromFieldId: null,
        dateToFieldId: null,
        groupFieldId: NO_GROUPING,
        // נתון חדש נפתח בלי שדה סיכום — הסיכום נבחר רק אחרי בחירת סוג חישוב SUM
        sumFieldId: null,
        detailFieldIds: source.fields
          .filter(f => f.isVisible)
          .slice(0, DEFAULT_DETAIL_FIELD_COUNT)
          .map(f => f.fieldId)
      });
      this.applyPeriodRequirement();
      // מקור טבלה — ללא בחירת סוג חישוב (SUM/COUNT נבחר ע"י המשתמש);
      // מקור ערך יחיד / פרוצדורה — DIRECT, כי אין שדה לבחירה
      this.applyCalculationType(this.calculationTypeIdForSource(source));
      return;
    }

    // עריכה: מהערך שנקרא מהמסד, לא מהטופס. getCalculationTypes ו-getSourceFields
    // חוזרים בסדר לא קבוע, וקריאה מהטופס כאן הייתה מוחקת ערך שעוד לא נכתב
    this.applyCalculationType(this.toCalculationTypeId(edit.calculationTypeId));
  }

  /**
   * ערך שמור שאינו ברשימת סוגי החישוב — מוסיפים לו אפשרות מוצגת,
   * כדי שהשדה בעריכה לא ייפתח ריק. הקוד נגזר מהתווית שנשמרה.
   */
  private ensureCalculationTypeOption(value: number | null | undefined, label: string | null | undefined): void {
    const typeId = this.toCalculationTypeId(value);
    if (typeId === null || this.calculationTypeOptions.some(option => Number(option.value) === typeId)) {
      return;
    }
    const code = this.codeFromLabel(label);
    // בחירת סוג החישוב מוגבלת ל-SUM / COUNT — אחרת הבחירה תוצג אך אינה ניתנת לשמירה
    if (code !== CALCULATION_SUM && code !== CALCULATION_COUNT) {
      return;
    }
    this.calculationTypeOptions = [
      ...this.calculationTypeOptions,
      { value: String(typeId), label: label || String(typeId), code: this.codeFromLabel(label) }
    ];
  }

  private codeFromLabel(label: string | null | undefined): string | null {
    const text = (label ?? '').trim();
    if (!text) {
      return null;
    }
    if (text.includes('סכימ')) {
      return CALCULATION_SUM;
    }
    if (text.includes('ספיר')) {
      return CALCULATION_COUNT;
    }
    if (text.includes('ערך ישיר')) {
      return CALCULATION_DIRECT;
    }
    return text.toUpperCase();
  }

  /** ממיר את המזהה השמור למספר — השרת והרשימה עובדים עם number, הטופס עם string */
  private toCalculationTypeId(value: CalculationTypeId | string | number | null | undefined): CalculationTypeId | null {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    const parsed = Number(value);
    return Number.isNaN(parsed) ? null : parsed;
  }

  /** מפעיל את הכללים שנגזרים מסוג החישוב (null = ללא בחירה) */
  private applyCalculationType(calculationTypeId: CalculationTypeId | string | number | null): void {
    const typeId = this.toCalculationTypeId(calculationTypeId);

    // ה-select מחזיר את הערך כפי שהוא ברשימה — מנרמלים למספר
    if (this.form.controls.calculationTypeId.value !== typeId) {
      this.form.controls.calculationTypeId.setValue(typeId, { emitEvent: false });
    }

    const sumControl = this.form.controls.sumFieldId;
    const groupControl = this.form.controls.groupFieldId;

    // הדרישה לסיכום נקבעת לפי סוג החישוב: רק SUM במקור שורות דורש שדה סיכום.
    // isSumCalculationType מזהה SUM גם לפני שהרשימה נטענה — לפי הערך השמור
    const typesLoaded = this.calculationTypeOptions.length > 0;
    const isSum = this.isRowsSource && this.isSumCalculationType(typeId);

    if (isSum) {
      sumControl.setValidators([Validators.required]);
    } else if (typesLoaded) {
      // הסתרת הסיכום — מנקים גם את הערך כדי שלא יישמר שדה מוסתר.
      // רק כשיש באמת בחירה שאינה SUM — ערך ממתין לעריכה נשמר עד שהרשימה תיטען
      sumControl.setValidators([]);
      sumControl.updateValueAndValidity({ emitEvent: false });
      if (typeId !== null) {
        sumControl.setValue(null, { emitEvent: false });
      }
    }
    sumControl.updateValueAndValidity({ emitEvent: false });

    // חישוב ישיר (DIRECT) אינו מקובץ — מנקים גם את הקיבוץ
    if (this.isDirectCalculationType(typeId) && groupControl.value !== NO_GROUPING) {
      groupControl.setValue(NO_GROUPING, { emitEvent: false });
    }

    this.applyDetailFieldRequirement();
    this.applyControlLockState();
    this.form.controls.calculationTypeId.updateValueAndValidity({ emitEvent: false });
  }

  /** מקור ללא שורות (ערך יחיד) — סוג החישוב DIRECT מאחורי הקלעים, כמו בפרוצדורה */
  private applyFixedCalculationType(): void {
    const direct = this.calculationTypeOptions.find(option => option.code === CALCULATION_DIRECT);
    const typeId = direct ? Number(direct.value) : null;
    if (this.form.controls.calculationTypeId.value !== typeId) {
      this.form.controls.calculationTypeId.setValue(typeId, { emitEvent: false });
    }
  }

  /**
   * נעילת שדות לפי מצב המקור — דרך ה-control ולא דרך `[disabled]` בתבנית.
   * שדה עם formControlName ו-`[disabled]` בתבנית מייצר אזהרה בקונסול
   * ("changed after checked"), ולכן המצב מוגדר ב-control עצמו.
   */
  private applyControlLockState(): void {
    // המקור עוד לא נטען — אין על מה להחליט. נעילה כאן הייתה נועלת את
    // "סוג חישוב" בטעות, ופותחת אותו רק ברינדור הבא
    if (this.selectedSource === null) {
      return;
    }

    this.setControlEnabled('calculationTypeId', this.isCalculationTypeVisible);
    this.setControlEnabled('sumFieldId', this.isSummaryVisible);
    this.setControlEnabled('detailFieldIds', !this.isScalarSource);
  }

  /** מפעיל/משבית control בלי לשלוח אירועי ערך, כדי לא להפעיל את כללי התלות מחדש */
  private setControlEnabled(name: 'calculationTypeId' | 'sumFieldId' | 'detailFieldIds', enabled: boolean): void {
    const control = this.form.controls[name];
    if (enabled && control.disabled) {
      control.enable({ emitEvent: false });
    } else if (!enabled && control.enabled) {
      control.disable({ emitEvent: false });
    }
  }


  private applyDetailFieldRequirement(): void {
    const control = this.form.controls.detailFieldIds;

    // פירוט נבחר רק במקור שורות; מקור ערך יחיד נועל את השדה (הנעילה עצמה בסוף המתודה)
    const controlEnabled = !this.isScalarSource;
    if (control.disabled && controlEnabled) {
      control.enable({ emitEvent: false });
    }

    if (this.isRowsSource) {
      control.setValidators([atLeastOneItemValidator]);
    } else {
      // אין פירוט לבחור — מנקים את הערך כדי שלא יישלח ויידחה בשרת
      if (control.value.length > 0) {
        control.setValue([], { emitEvent: false });
      }
      control.clearValidators();
    }
    control.updateValueAndValidity({ emitEvent: false });
    // אי-אפשר לבחור שדות פירוט במקור ערך יחיד — הנעילה נקבעת ב-control עצמו
    this.setControlEnabled('detailFieldIds', !this.isScalarSource);
  }


  private resetDependentFields(): void {
    this.dateRangeMode = 'period';
    // תנאי הסינון שייכים למקור הקודם — אינם תקפים למקור אחר
    this.filterRoot = null;
    this.form.patchValue(
      {
        sumFieldId: null,
        groupFieldId: NO_GROUPING,
        // כאן שדות התאריך עוד לא נטענו — התקופה תיקבע ב-applyDefaultsAfterSourceSelected
        dateRangeType: null,
        dateFromFieldId: null,
        dateToFieldId: null,
        detailFieldIds: [],
        cardSourceId: null,
        iconCode: null
      },
      { emitEvent: false }
    );
  }

  private resetForm(): void {
    this.selectedSource = null;
    this.lastSourceId = null;
    this.dateRangeMode = 'period';
    // שדות התאריך נקבעים מחדש עם טעינת המקור
    this.createdDateFieldId = null;
    this.secondaryDateFieldId = null;
    this.periodDateFieldId = null;
    // התצוגה של הדיאלוג הקודם אינה תקפה לטופס החדש
    this.clearPreview();
    // לפני startMode, שקובע את המצב מחדש לפי metric
    this.editingMetricId = null;
    this.editingRowVersion = null;
    this.pendingEditMetric = null;
    this.filterRoot = null;
    // ערכי הרשימות נטענים מחדש לפי העץ של הנתון שנפתח
    this.filterValueOptions.clear();
    this.filterValueLoads.clear();
    this.form.reset({
      name: '',
      sourceId: null,
      cardSourceId: null,
      iconCode: null,
      // ברירת המחדל של נתון חדש: "לפי מסנן הלוח" — נכון גם לפני שרשימת
      // התקופות נטענה, שהרי הערך הוא קבוע ולא תלוי בטבלה
      dateRangeType: DASHBOARD_PERIOD,
      dateFromFieldId: null,
      dateToFieldId: null,
      calculationTypeId: null,
      sumFieldId: null,
      // "ללא קיבוץ" ברשימה = 0, ואילו בטופס נשמר null — כך ה-select מציג את השורה
      groupFieldId: NO_GROUPING,
      detailFieldIds: [],
      displayInDashboard: true
    });
    // reset מעדכן ערכים בלי emitEvent, לכן מסדירים את הוולידטורים ידנית
    this.applyCalculationType(this.form.controls.calculationTypeId.value);
    this.applyPeriodRequirement();
  }

 
  private tryApplyEditValues(): void {
    const edit = this.pendingEditMetric;
    if (!edit) {
      return;
    }

    // הערכים נבחרים מתוך הרשימות — לפני שהן הגיעו ה-select מציג ריק.
    // התלות האמיתית היא במקורות; תקופה וסמל הם שדות נפרדים, וחסרונם
    // לא צריך לעכב את שאר העריכה
    if (this.sources.length === 0) {
      return;
    }

    const sourceId = edit.sourceId == null ? null : String(edit.sourceId);
    if (sourceId === null) {
      this.pendingEditMetric = null;
      return;
    }

    // מקור שלא ברשימה (למשל הושבת) — לא ניתן להציג את שדותיו
    if (!this.sources.some(option => option.value === sourceId)) {
      this.notifications.error('מקור הנתונים של הנתון אינו זמין — לא ניתן להציג את פרטיו');
      this.pendingEditMetric = null;
      return;
    }

    // קביעת המקור מפעילה טעינת שדות; ערכי התלות יוחלו כשהם יגיעו
    if (this.form.controls.sourceId.value !== sourceId) {
      this.form.controls.sourceId.setValue(sourceId);
      return;
    }

    // הערך זהה אך שדות המקור לא נטענו (למשל כשהמקור של הנתון הוא הראשון ברשימה
    // ו-selectDefaultSource קבע אותו בלי לשדר אירוע) — טוענים כאן, אחרת
    // selectedSource נשאר null לכל אורך חיי הטופס
    if (!this.selectedSource || this.selectedSource.sourceId !== Number(sourceId)) {
      this.ensureSourceLoaded(Number(sourceId));
      return;
    }

    this.form.patchValue({
      name: edit.metricName ?? '',
      // הסמל השמור מוחל תמיד. רק כש-cardIcons כבר נטענה והסמל אינו בה —
      // נשארת הבחירה הקיימת, כי ערך שאינו ברשימה יציג ריק
      cardSourceId: this.cardIcons.length === 0
        ? edit.iconCode ?? null
        : this.cardIcons.some(option => option.value === edit.iconCode)
          ? edit.iconCode ?? null
          : this.form.controls.cardSourceId.value,
      iconCode: edit.iconCode ?? null,
      // מהשרת המזהה מגיע כ-number; ה-select מחזיק מחרוזת — מנרמלים כדי שהבחירה תוצג
      calculationTypeId: this.toCalculationTypeId(edit.calculationTypeId),
      groupFieldId: edit.groupFieldId ?? NO_GROUPING,
      sumFieldId: edit.sumFieldId ?? null,
      // פירוט נשמר רק למקור שורות — במקור ערך יחיד השדות קבועים בקטלוג
      detailFieldIds: this.isRowsSource
        ? (edit.detailFieldIds ?? []).filter(fieldId =>
            this.selectedSource!.fields.some(field => field.fieldId === fieldId))
        : [],
      displayInDashboard: edit.isActive ?? true
    });

    // תנאי הסינון השמורים (מטבלאות הסינון) נטענים לעורך, כדי שהעריכה
    // תתחיל מהעץ שנשמר. אין תנאים — העורך נשאר ריק
    this.filterRoot = toFilterRoot(edit.filters ?? null);
    this.ensureFilterValueOptions();

    // כללי התלות (דרישת סיכום, נעילת שדות) — לפי סוג החישוב שנשמר.
    // מהמסד ולא מהטופס: המסלול הזה רץ גם לפני ש-getCalculationTypes חזר,
    // ואז הטופס עוד null. applyCalculationType מנקה שדה סיכום שאינו SUM,
    // ולכן שדה הסיכום מוחזר מיד אחריו — ורק כשהרשימה כבר מאשרת SUM
    const storedTypeId = this.toCalculationTypeId(edit.calculationTypeId);
    this.applyCalculationType(storedTypeId);

    // הרשימה עוד לא הגיעה — אין לדעת אם המזהה השמור הוא SUM, ושדה הסיכום
    // לא יוחזר. ממתינים ל-getCalculationTypes, שקורא שוב ל-tryApplyEditValues
    if (this.calculationTypeOptions.length === 0) {
      return;
    }

    this.restoreStoredSumField(storedTypeId, edit.sumFieldId ?? null);
    // כל הרשימות שהעריכה תלויה בהן הגיעו — אפשר לשחרר את הנתון
    this.pendingEditMetric = null;
  }

  isFieldInvalid(controlName: keyof typeof this.form.controls): boolean {
    const control = this.form.controls[controlName];
    return control.invalid && (control.dirty || control.touched);
  }

  /** "שדות להצגה בפירוט" ריקים אחרי שינוי או ניסיון שמירה */
  get isDetailFieldsInvalid(): boolean {
    const control = this.form.controls.detailFieldIds;
    return this.isRowsSource && control.invalid && (control.dirty || control.touched);
  }

  get isScalarSource(): boolean {
    return this.selectedSource !== null && !this.isRowsSource;
  }


  isFieldFilled(fieldName: FormFieldName): boolean {
    const value = this.form.controls[fieldName].value;
    return value !== null && value !== undefined && value !== '';
  }

 
  isFieldEmptyForDisplay(fieldName: FormFieldName): boolean {
    if (!this.isFieldFilled(fieldName)) {
      return true;
    }
    return fieldName === 'groupFieldId' && this.form.controls.groupFieldId.value === NO_GROUPING;
  }

  /** מוסיפה את מחלקת "ריק" לשדה — ה-SCSS צובעת אותו באפור */
  fieldStateClass(fieldName: FormFieldName): Record<string, boolean> {
    return { empty: this.isFieldEmptyForDisplay(fieldName) };
  }

 
  private reportIncompleteForm(): void {
    this.form.markAllAsTouched();
    this.notifications.error(INCOMPLETE_FORM_MESSAGE);
  }

  private onlyDetailFieldsInvalid(): boolean {
    const { detailFieldIds, ...others } = this.form.controls;
    const othersValid = Object.values(others).every(control => control.valid);
    return !detailFieldIds.valid && othersValid;
  }


  readonly filterLogicOptions: Array<{ value: FilterLogic; label: string }> = [
    { value: 'AND', label: 'וגם (AND)' },
    { value: 'OR', label: 'או (OR)' }
  ];

  get filterFields(): DataSourceField[] {
    const fields = this.selectedSource?.fields ?? [];
    const visible = fields.filter(field => field.isVisible !== false);
    // מיון יציב: המסומנים לסינון קודם, ושמירה על סדר השדות מהמקור
    return [...visible.filter(field => field.isFilterable), ...visible.filter(field => !field.isFilterable)];
  }

  /** תנאי ראשון — נוצר שורש AND אוטומטית */
  addFirstFilterCondition(): void {
    this.filterRoot = {
      kind: 'group',
      id: newFilterId(),
      logic: 'AND',
      children: [newFilterCondition()]
    };
  }

  addFilterCondition(group: FilterGroup): void {
    const next = cloneFilterNode(this.filterRoot) as FilterGroup | null;
    const target = next ? findFilterGroup(next, group.id) : null;
    if (!next || !target) {
      return;
    }
    target.children = [...target.children, newFilterCondition()];
    this.filterRoot = next;
  }

  /** קבוצה חדשה — הכפתור מוסתר ברמה האחרונה, וגם כאן לא נוצרת מתחתיה */
  addFilterGroup(group: FilterGroup): void {
    const next = cloneFilterNode(this.filterRoot) as FilterGroup | null;
    const target = next ? findFilterGroup(next, group.id) : null;
    if (!next || !target || filterDepthOf(next, group.id) >= MAX_FILTER_DEPTH) {
      return;
    }
    target.children = [...target.children, newFilterGroup()];
    this.filterRoot = next;
  }

  /** הסרת תנאי או קבוצה — קבוצה שנשארה ריקה נמחקת עמו */
  removeFilterNode(node: FilterNode): void {
    const next = cloneFilterNode(this.filterRoot) as FilterGroup | null;
    if (!next) {
      return;
    }
    if (next.id === node.id) {
      // מחיקת השורש — חוזרים לטופס ריק עם תנאי אחד, לא לעץ חסר
      this.filterRoot = { kind: 'group', id: next.id, logic: next.logic, children: [newFilterCondition()] };
      return;
    }
    if (!removeFromFilterTree(next, node.id)) {
      return;
    }
    // שומרים על קבוצת שורש גם כשהתת-קבוצות התרוקנו, כדי שהכפתורים יישארו
    this.filterRoot = normalizeFilterRoot(pruneEmptyFilterGroups(next));
  }

  /** החלפת AND / OR של קבוצה */
  setFilterLogic(group: FilterGroup, logic: FilterLogic): void {
    this.updateFilterGroup(group, target => {
      target.logic = logic === 'OR' ? 'OR' : 'AND';
    });
  }

  /** בחירת שדה — האופרטור והערך שייכים לשדה הקודם ולכן מתאפסים */
  setFilterField(group: FilterGroup, condition: FilterCondition, field: DataSourceField | null): void {
    const fieldId = field?.fieldId ?? null;
    this.updateFilterCondition(group, condition, updated => {
      if (updated.fieldId === fieldId) {
        return;
      }
      updated.fieldId = fieldId;
      updated.operator = '';
      updated.value = null;
      updated.values = [];
    });

    // שדה רשימה — טוענים את ערכיו מראש, כדי שהבורר לא ייפתח ריק
    if (field !== null && (field.filterInputType ?? '').toUpperCase() === FILTER_INPUT_LIST) {
      this.loadFilterValueOptions(field.fieldId);
    }
  }

  /**
   * האופרטורים הזמינים לתנאי: כל הפעילים מ-CTRL_FilterOperators,
   * פרט ל"ריק" / "אינו ריק" שאינם מוצעים לשדה שלא יכול להיות ריק.
   */
  filterOperatorOptions(condition: FilterCondition): FilterOperator[] {
    const field = this.filterFieldOf(condition.fieldId);
    const allowed = this.filterOperators.filter(operator =>
      NULL_OPERATORS.includes((operator.code ?? '').toUpperCase())
        ? field?.isNullable === true
        : true);

    // יש לתנאי אופרטור והוא אינו בין הפעילים — רשומה סינתטית כדי שה-select
    // יציג אותו ולא ייפתח ריק. הבחירה מסומנת ב-select בדיוק כפי שהיא, ואינה מנוקה
    const current = this.operatorOptionOf(condition.operator);
    if (!current) {
      return allowed;
    }

    // הרשומה הסינתטית מוצגת בסוף — אחרי כל הפעילים, ובגלל אובייקט נפרד
    // גם כשהקוד קיים ברשימה אבל הוסתר מהתנאי הזה (למשל "ריק" לשדה שאינו nullable)
    return [...allowed, current];
  }

  /** בחירת אופרטור — ערך נשמר רק כשהאופרטור מחייב ערך, ובצורתו המתאימה */
  setFilterOperator(group: FilterGroup, condition: FilterCondition, code: string | null): void {
    const operator = code === null ? null : this.operatorOptionOf(code);
    this.updateFilterCondition(group, condition, updated => {
      updated.operator = operator?.code ?? '';
      if (!operator?.needsValue) {
        // אין רכיב ערך — הערך הקודם מנוקה כדי שלא יישמר תנאי לא הגיוני
        updated.value = null;
        updated.values = [];
      } else if (filterIsMultiValue(updated)) {
        // IN / NOT_IN — רכיב הערכים מוצג, והערך היחיד מנוקה
        updated.value = null;
      } else {
        updated.values = [];
      }
    });
  }

  /** ערך יחיד — מחרוזת; מתאריך נשמרת כ-YYYY-MM-DD */
  setFilterValue(group: FilterGroup, condition: FilterCondition, value: unknown): void {
    const text = value instanceof Date ? toIsoDate(value) : value == null ? null : String(value);
    this.updateFilterCondition(group, condition, updated => {
      updated.value = text;
    });
  }

  /** ערכים מרובים — המערך שנבחר בבורר המרובה */
  setFilterValues(group: FilterGroup, condition: FilterCondition, values: unknown): void {
    this.updateFilterCondition(group, condition, updated => {
      updated.values = Array.isArray(values) ? values.map(value => String(value)) : [];
    });
  }

  /** ערכי רשימה שהוקלדו כטקסט מופרד בפסיקים */
  setFilterValuesText(group: FilterGroup, condition: FilterCondition, text: string | null): void {
    const values = (text ?? '')
      .split(',')
      .map(value => value.trim())
      .filter(value => value.length > 0);
    this.updateFilterCondition(group, condition, updated => {
      updated.values = values;
    });
  }

  /** הטקסט בשדה הערכים — איחוד הערכים שהוקלדו */
  filterValuesText(condition: FilterCondition): string {
    return (condition.values ?? []).join(', ');
  }

  /** האם לתנאי יש רכיב ערך — לפי needsValue של האופרטור שנבחר */
  filterNeedsValue(condition: FilterCondition): boolean {
    return this.filterOperatorOf(condition)?.needsValue === true;
  }

  /** האם התנאי מקבל כמה ערכים (IN / NOT_IN) — בורר מרובה */
  isFilterMultiValue(condition: FilterCondition): boolean {
    return filterIsMultiValue(condition);
  }

  /** שדה תאריך — רכיב הערך הוא בורר תאריך */
  isFilterDateField(condition: FilterCondition): boolean {
    return isDateType(this.filterFieldOf(condition.fieldId)?.dataType);
  }

  /** שדה מסוג רשימה — ערכיו נבחרים מתוך CTRL_FilterValueLists, ולא מוקלדים */
  isFilterListField(condition: FilterCondition): boolean {
    return (this.filterFieldOf(condition.fieldId)?.filterInputType ?? '').toUpperCase() === FILTER_INPUT_LIST;
  }

  /** ערכי הבורר של התנאי — הרשימה שנטענה מהשרת, או ריקה עד שהיא מגיעה */
  filterValueOptionsOf(condition: FilterCondition): FilterValueOption[] {
    return condition.fieldId === null
      ? []
      : this.filterValueOptions.get(condition.fieldId) ?? [];
  }

  /** האם הרשימה של התנאי עדיין נטענת — לפני שנקבעו ערכיה */
  isFilterValueOptionsLoading(condition: FilterCondition): boolean {
    return condition.fieldId !== null
      && !this.filterValueOptions.has(condition.fieldId)
      && !this.filterValueLoads.has(condition.fieldId);
  }

  /** האם הקבוצה נמצאת ברמה שמתחתיה אסור להוסיף קבוצה */
  isFilterMaxDepth(group: FilterGroup): boolean {
    return this.filterRoot === null || filterDepthOf(this.filterRoot, group.id) >= MAX_FILTER_DEPTH;
  }

  filterFieldOf(fieldId: number | null): DataSourceField | null {
    if (fieldId === null) {
      return null;
    }
    const fields = this.selectedSource?.fields ?? [];
    // מחפשים בכל השדות — גם בשדה שכבר נבחר ואינו מוצע עוד, כדי שהתצוגה לא תתרוקן
    return fields.find(field => field.fieldId === fieldId) ?? null;
  }

  filterDateValue(value: string | null): Date | null {
    if (!value) {
      return null;
    }
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
  }

  /** תנאי חסר — שדה, אופרטור או ערך חובה (תצוגה בלבד; אינו חוסם שמירה) */
  get hasIncompleteFilterCondition(): boolean {
    return collectFilterConditions(this.filterRoot).some(condition => {
      if (condition.fieldId === null || !condition.operator) {
        return true;
      }
      if (!this.filterNeedsValue(condition)) {
        return false;
      }
      if (filterIsMultiValue(condition)) {
        return !Array.isArray(condition.values) || condition.values.length === 0;
      }
      return condition.value === null || String(condition.value).trim() === '';
    });
  }

  isFilterGroup = (node: FilterNode): node is FilterGroup => node.kind === 'group';

  trackFilterNode = (_index: number, node: FilterNode): number => node.id;

  /**
   * האופרטור של התנאי כפי שהוא מוצג ב-select.
   * קודם הרשימה הפעילה; ואם הקוד השמור אינו בה — רשומה סינתטית עם הקוד עצמו כתווית.
   */
  private operatorOptionOf(code: string | null | undefined): FilterOperator | null {
    const normalized = (code ?? '').trim();
    if (!normalized) {
      return null;
    }

    return this.filterOperators.find(operator =>
        (operator.code ?? '').toUpperCase() === normalized.toUpperCase())
      ?? {
        code: normalized,
        label: normalized,
        needsValue: true,
        isMultiValue: MULTI_VALUE_OPERATORS.includes(normalized.toUpperCase())
      };
  }

  private filterOperatorOf(condition: FilterCondition): FilterOperator | null {
    // אותה רשומה שהרשימה מציגה — כדי שהתנאי יוצג ולא יישאר "ריק" בגלל קוד שאינו פעיל
    return this.operatorOptionOf(condition.operator);
  }

  /** טוען ערכי בורר לשדה רשימה — פעם אחת לכל שדה, ובשקט כשהטעינה נכשלה */
  private loadFilterValueOptions(fieldId: number): void {
    if (this.filterValueOptions.has(fieldId) || this.filterValueLoads.has(fieldId)) {
      return;
    }
    // מסומן לפני הקריאה — גם כשלון לא מפעיל ניסיון חוזר בכל רינדור
    this.filterValueLoads.add(fieldId);

    this.subscriptions.add(
      this.service.getFilterValueOptions(fieldId).subscribe({
        next: options => this.filterValueOptions.set(fieldId, options),
        error: (error: unknown) => this.notifications.errorFromServer(error, 'טעינת ערכי הסינון נכשלה')
      })
    );
  }

  /** טוען את ערכי הרשימה של כל שדה LIST בעץ העריכה — תנאי שנשמר מוצג עם ערכיו */
  private ensureFilterValueOptions(): void {
    for (const condition of collectFilterConditions(this.filterRoot)) {
      const field = this.filterFieldOf(condition.fieldId);
      if (field !== null && this.isFilterListField(condition)) {
        this.loadFilterValueOptions(field.fieldId);
      }
    }
  }

  private updateFilterGroup(group: FilterGroup, mutate: (group: FilterGroup) => void): void {
    const next = cloneFilterNode(this.filterRoot) as FilterGroup | null;
    if (!next) {
      return;
    }
    // ההורה המרנדר הוא הגרסה הישנה של העץ — מאתרים את הקבוצה לפי המזהה בהעתק
    const target = findFilterGroup(next, group.id);
    if (!target) {
      return;
    }
    mutate(target);
    this.filterRoot = next;
  }

  /** עדכון תנאי בודד — העץ מוחלף בהעתק, ולכן הקלט של ההורה אינו משתנה במקום */
  private updateFilterCondition(
    group: FilterGroup,
    condition: FilterCondition,
    mutate: (condition: FilterCondition) => void
  ): void {
    this.updateFilterGroup(group, target => {
      const found = target.children.find(
        child => child.kind === 'condition' && child.id === condition.id
      );
      if (found?.kind === 'condition') {
        mutate(found);
      }
    });
  }

  
  /** שמירה בקטלוג המרכזי */
  save(): void {
    // טווח התאריכים אינו נבדק על ידי הוולידטורים של הטופס (תלוי באופן התקופה)
    if (this.isRangeModeInvalid) {
      this.form.controls.dateFromFieldId.markAsTouched();
      this.form.controls.dateToFieldId.markAsTouched();
      this.notifications.error(DATE_RANGE_REQUIRED_MESSAGE);
      return;
    }

    if (!this.form.valid) {
      // ההודעה הייעודית מוצגת כשהיא הסיבה היחידה לחסימה
      if (this.onlyDetailFieldsInvalid()) {
        this.notifications.error(DETAIL_FIELDS_REQUIRED_MESSAGE);
      } else {
        this.reportIncompleteForm();
      }
      return;
    }

    this.saving = true;

    const metricId = this.editingMetricId;
    if (metricId !== null) {
      // עריכה: עדכון השורה הקיימת — לא נוצרת רשומה חדשה
      this.subscriptions.add(
        this.service.updateMetric(metricId, this.buildDraft(), this.editingRowVersion).subscribe({
          next: () => {
            this.saving = false;
            this.notifications.success('הנתון עודכן');
            this.saved.emit(metricId);
            this.cancel();
          },
          error: (error: unknown) => {
            this.saving = false;
            this.reportSaveError(error, 'עדכון הנתון נכשל');
          }
        })
      );
      return;
    }

    this.subscriptions.add(
      this.service.save(this.buildDraft()).subscribe({
        next: id => {
          this.saving = false;
          this.notifications.success('הנתון נוסף לקטלוג');
          this.saved.emit(id);
          this.cancel();
        },
        error: (error: unknown) => {
          this.saving = false;
          this.reportSaveError(error, 'שמירת הנתון נכשלה');
        }
      })
    );
  }

  private reportSaveError(error: unknown, fallbackMessage: string): void {
    this.notifications.errorFromServer(error, fallbackMessage);
  }

  /** ביטול: סוגר את הדיאלוג בלי לשמור דבר */
  cancel(): void {
    this.visible = false;
    this.visibleChange.emit(false);
  }

  private buildDraft(): MetricDraft {
    // disabled controls אינם נכללים ב-value — getRawValue שומר על הקריאה שלהם
    const value = this.form.getRawValue();
    const isRange = this.dateRangeMode === 'range';
    const isRows = this.isRowsSource;

    return {
      name: value.name.trim(),
      // המזהה מחרוזת בטופס; השרת מצפה ל-int
      sourceId: value.sourceId === null ? null : Number(value.sourceId),
      // מקור ללא בחירת סוג חישוב (פרוצדורה / ערך יחיד) — DIRECT מאחורי הקלעים
      calculationTypeId: !this.isCalculationTypeVisible
        ? this.calculationTypeIdForSource()
        : this.toCalculationTypeId(value.calculationTypeId),
      // סיכום נשלח רק ב-SUM במקור שורות; applyCalculationType כבר מנקה את הערך אחרת
      sumFieldId: isRows && this.isSumCalculationType(value.calculationTypeId)
        ? value.sumFieldId
        : null,
      // 0 ברשימה = "ללא קיבוץ"; השרת שומר null. מקור ערך יחיד אינו מקובץ.
      groupFieldId: !isRows || value.groupFieldId === NO_GROUPING ? null : value.groupFieldId,
      // null = טווח תאריכים מפורש; אחרת התקופה שנבחרה —
      // DASHBOARD ("לפי מסנן לוח הבקרה") או מספר הימים כפי שהוא בקטלוג
      // הטווח הוא מהתאריך המוקדם למאוחר באותה עמודה — השדה שנבחר נשמר בשני הקצוות
      dateRangeType: isRange ? null : value.dateRangeType,
      // עמודת התאריך של הנתון נשמרת בשני המצבים; בטווח היא גם שני הקצוות
      dateFieldId: this.periodDateFieldId,
      dateFromFieldId: isRange ? this.periodDateFieldId : null,
      dateToFieldId: isRange ? this.periodDateFieldId : null,
      iconCode: value.iconCode,
      detailFieldIds: isRows ? [...value.detailFieldIds] : [],
      displayInDashboard: value.displayInDashboard,
      // תנאי הסינון נשלחים כצומת שורש אחד; תנאי שלא מולא נשלח כמות שהוא
      // והשרת משליך אותו — כך תנאי ריק לא חוסם שמירה ולא נשמר
      filters: this.filterRoot
    };
  }
}

/** אפשרות שדה בתבנית — תואמת לשדות שחוזרים מהשרת */
type DataSourceFieldOption = DataSource['fields'][number];

/** שדה התאריך הבסיסי — CreatedDate (קיים בכל מקור) */
function isCreatedDateName(fieldName: string | null | undefined): boolean {
  return (fieldName ?? '').trim().toLowerCase() === 'createddate';
}

function isDateType(dataType: string | null | undefined): boolean {
  if (!dataType) {
    return false;
  }
  const normalized = dataType.toLowerCase();
  return normalized.includes('date') || normalized.includes('time');
}

/* ---------------------- עזרי עץ תנאי הסינון ---------------------- */

/** תנאי חדש — ריק עד שהמשתמש בוחר שדה ואופרטור */
function newFilterCondition(): FilterCondition {
  return { kind: 'condition', id: newFilterId(), fieldId: null, operator: '', value: null, values: [] };
}

/**
 * קבוצה חדשה — AND כברירת מחדל. נוצרת עם תנאי ריק אחד, כדי שיהיה בה
 * על מה ללחוץ: קבוצה ריקה הייתה מרונדרת בלי כפתורי "הוספת תנאי".
 */
function newFilterGroup(): FilterGroup {
  return { kind: 'group', id: newFilterId(), logic: 'AND', children: [newFilterCondition()] };
}

/** מזהה מקומי בלבד — אינו נשמר בשרת */
function newFilterId(): number {
  return Math.floor(Math.random() * 1_000_000_000);
}

/** העתקה עמוקה של צומת — העץ מוחלף ולא משתנה במקום */
function cloneFilterNode(node: FilterNode | null): FilterNode | null {
  if (node === null) {
    return null;
  }
  if (node.kind === 'condition') {
    return { ...node, values: [...node.values] };
  }
  return { ...node, children: node.children.map(child => cloneFilterNode(child) as FilterNode) };
}

/** אופרטור של ערכים מרובים (IN / NOT_IN) — חייב לפחות ערך אחד */
function filterIsMultiValue(condition: FilterCondition): boolean {
  const code = (condition.operator ?? '').toUpperCase();
  return MULTI_VALUE_OPERATORS.includes(code);
}

function findFilterGroup(group: FilterGroup, id: number): FilterGroup | null {
  if (group.id === id) {
    return group;
  }
  for (const child of group.children) {
    if (child.kind === 'group') {
      const found = findFilterGroup(child, id);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

/** עומק הקבוצה — השורש ברמה 1; 0 = לא נמצאה */
function filterDepthOf(group: FilterGroup, id: number, depth = 1): number {
  if (group.id === id) {
    return depth;
  }
  for (const child of group.children) {
    if (child.kind === 'group') {
      const found = filterDepthOf(child, id, depth + 1);
      if (found > 0) {
        return found;
      }
    }
  }
  return 0;
}

/** מוחק את הצומת עם המזהה — מחזיר האם נמצאה */
function removeFromFilterTree(group: FilterGroup, id: number): boolean {
  const index = group.children.findIndex(child => child.id === id);
  if (index >= 0) {
    group.children = [...group.children.slice(0, index), ...group.children.slice(index + 1)];
    return true;
  }
  for (const child of group.children) {
    if (child.kind === 'group' && removeFromFilterTree(child, id)) {
      return true;
    }
  }
  return false;
}

/**
 * מסיר קבוצות שנשארו בלי ילדים — כך הן לא נשארות בעץ כתיבה מתה.
 * אם השורש התרוקן, הוא חוזר להיות קבוצה עם תנאי ריק אחד ולא null:
 * הצגת הטופס נשארת זמינה ("הוספת תנאי" / "הוספת קבוצה").
 */
function pruneEmptyFilterGroups(group: FilterGroup): FilterGroup | null {
  group.children = group.children
    .map(child => (child.kind === 'group' ? pruneEmptyFilterGroups(child) : child))
    .filter((child): child is FilterNode => child !== null);

  // הקבוצה הזאת (לא השורש) התרוקנה — היא נמחקת יחד עם הילדים שלה
  return group.children.length === 0 ? null : group;
}

/**
 * עץ שתרוקן לגמרי חוזר לקבוצה עם תנאי ריק אחד — ולא null,
 * כדי שכפתורי "הוספת תנאי" / "הוספת קבוצה" יישארו מוצגים.
 */
function normalizeFilterRoot(root: FilterGroup | null): FilterGroup | null {
  if (root === null) {
    return null;
  }
  return root.children.length === 0
    ? { kind: 'group', id: root.id, logic: root.logic, children: [newFilterCondition()] }
    : root;
}

/** כל התנאים בעץ, בכל עומק */
function collectFilterConditions(node: FilterNode | null): FilterCondition[] {
  if (node === null) {
    return [];
  }
  if (node.kind === 'condition') {
    return [node];
  }
  return node.children.flatMap(collectFilterConditions);
}

/**
 * עץ הסינון השמור (מטבלאות הסינון) מומר לעץ העורך:
 * כל צומת מקבל מזהה מקומי חדש, והאופרטור נשמר בקוד הקנוני שלו.
 * תנאי בלי שדה או בלי אופרטור מושלך — עורך בלי אופרטור אינו תנאי תקף,
 * והשרת ממילא מתעלם ממנו, ולכן הסתרתו הייתה מונעת מהמשתמש לראות שהתנאי חסר.
 */
function toFilterRoot(node: MetricFilterNodeDto | null): FilterGroup | null {
  if (node === null || (node.kind ?? 'group') !== 'group') {
    return null;
  }

  const root = toFilterGroup(node);
  return root.children.length === 0 ? null : root;
}

function toFilterGroup(node: MetricFilterNodeDto): FilterGroup {
  const children = (node.children ?? [])
    .map(child => toFilterNode(child))
    .filter((child): child is FilterNode => child !== null);

  return {
    kind: 'group',
    id: newFilterId(),
    logic: (node.logic ?? '').toUpperCase() === 'OR' ? 'OR' : 'AND',
    children
  };
}

function toFilterNode(node: MetricFilterNodeDto): FilterNode | null {
  return (node.kind ?? 'group') === 'group'
    ? toFilterGroup(node)
    : toFilterCondition(node);
}

function toFilterCondition(node: MetricFilterNodeDto): FilterCondition | null {
  if (node.fieldId == null) {
    return null;
  }

  // תנאי שנשמר בלי אופרטור — אינו תנאי שאפשר להציג: העורך מחייב אופרטור,
  // והשרת דוחה תנאי כזה בשמירה. אין לו מה להראות, ולכן הוא מושלך בקריאה
  const operator = (node.operatorCode ?? '').trim();
  if (operator.length === 0) {
    return null;
  }

  return {
    kind: 'condition',
    id: newFilterId(),
    fieldId: node.fieldId,
    operator,
    value: node.value ?? null,
    values: node.values ? [...node.values] : []
  };
}

/** Date → "YYYY-MM-DD" — התאריך נשמר בעץ כמחרוזת */
function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}
