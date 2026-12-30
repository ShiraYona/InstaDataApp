import { CommonModule } from '@angular/common';
import { AfterViewChecked, ChangeDetectorRef, Component, EventEmitter, Input, OnChanges, OnDestroy, Output,
         SimpleChanges, ViewChild, ViewEncapsulation, ElementRef, inject } from '@angular/core';
import { AbstractControl, FormBuilder, FormsModule, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { DatePickerModule } from 'primeng/datepicker';
import { DialogModule } from 'primeng/dialog';
import { InputGroupModule } from 'primeng/inputgroup';
import { InputGroupAddonModule } from 'primeng/inputgroupaddon';
import { MultiSelectModule } from 'primeng/multiselect';
import { SelectModule } from 'primeng/select';
import { TooltipModule } from 'primeng/tooltip';
import { Subject, Subscription, debounceTime, finalize, switchMap } from 'rxjs';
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

const DETAIL_FIELDS_REQUIRED_MESSAGE = 'יש לבחור לפחות שדה אחד להצגה בפירוט';

const DATE_RANGE_REQUIRED_MESSAGE = 'בטווח תאריכים יש לבחור שדה תאריך, תאריך התחלה ותאריך סיום';
const FILTER_INCOMPLETE_MESSAGE = 'יש להשלים את תנאי הסינון — תנאי בלי שדה, אופרטור או ערך לא יישמר';

 
function atLeastOneItemValidator(control: AbstractControl): ValidationErrors | null {
  const value: unknown = control.value;
  return Array.isArray(value) && value.length > 0 ? null : { required: true };
}

const NO_GROUPING = 0;

const CALCULATION_DIRECT = 'DIRECT';
const CALCULATION_SUM = 'SUM';
const CALCULATION_COUNT = 'COUNT';

const DATE_RANGE_IDENTIFIER = '-1';

const SOURCE_TYPE_PROCEDURE = 'PROCEDURE';

const OUTPUT_TYPE_ROWS = 'ROWS';

const OUTPUT_TYPE_SCALAR = 'SCALAR';

function isSumCalculationType(calculationTypeId: CalculationTypeId | null, options: LookupOption[]): boolean {
  if (calculationTypeId === null) {
    return false;
  }
  return options.find(option => Number(option.value) === calculationTypeId)?.isSum ?? false;
}

export type DateRangeMode = 'period' | 'range';

const DASHBOARD_PERIOD_LABEL = 'טווח תאריכים מהטבלה';

const LEGACY_LOOKUP_LABELS: Record<string, string> = {};

const MAX_FILTER_DEPTH = 3;
const FILTER_VALUE_PAGE_SIZE = 10;
const FILTER_INPUT_LIST = 'LIST';

const FILTER_INPUT_TEXT = 'TEXT';
const FILTER_INPUT_NUMBER = 'NUMBER';
const FILTER_INPUT_DATE = 'DATE';

type FormFieldName =
  | 'name'
  | 'sourceId'
  | 'cardSourceId'
  | 'calculationDayId'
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
    CheckboxModule,
    SelectModule,
    MultiSelectModule,
    DatePickerModule,
    InputGroupModule,
    InputGroupAddonModule,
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

  private editingMetric: MetricListItemDto | null = null;

  private editingRowVersion: string | null = null;

  filterOperators: FilterOperator[] = [];

  filterRoot: FilterGroup | null = null;

  private readonly filterValueOptions = new Map<number, FilterValueOption[]>();

  private readonly filterValueLoads = new Set<number>();

  private readonly filterValueErrors = new Set<number>();

  private readonly filterValueHasMore = new Map<number, boolean>();

  private readonly filterValuePages = new Map<number, number>();

  private readonly filterValueSearches = new Map<number, string>();

  private readonly filterValueSearchTriggers = new Map<number, Subject<string>>();

  private readonly filterValueSearchSubs = new Map<number, Subscription>();

  private readonly filterDateBounds = new Map<string, { min: Date | null; max: Date | null }>();

  private readonly filterDateBoundsLoads = new Map<string, Subscription>();

  private readonly filterDateCache = new Map<number, { iso: string; date: Date }>();

  private pendingEditMetric: MetricListItemDto | null = null;

  private requestedSourceId: number | null = null;

  private readonly cdr = inject(ChangeDetectorRef);

  private editFillVersion = 0;

  readonly form = this.fb.group({
    name: this.fb.control<string>('', { nonNullable: true, validators: [Validators.required] }),
    sourceId: this.fb.control<string | null>(null, { validators: [Validators.required] }),
    cardSourceId: this.fb.control<string | null>(null),
    iconCode: this.fb.control<string | null>(null),
    calculationDayId: this.fb.control<string | null>(null),
    dateFromFieldId: this.fb.control<number | null>(null),
    dateToFieldId: this.fb.control<number | null>(null),
    calculationTypeId: this.fb.control<CalculationTypeId | null>(null, { validators: [Validators.required] }),
    sumFieldId: this.fb.control<number | null>(null, { validators: [Validators.required] }),
    groupFieldId: this.fb.control<number | null>(null),
    detailFieldIds: this.fb.control<number[]>([], {
      nonNullable: true,
      validators: [atLeastOneItemValidator]
    }),
    displayInDashboard: this.fb.control<boolean>(true, { nonNullable: true })
  });

  get isEditing(): boolean {
    return this.editingMetricId !== null;
  }
  clearPreview(): void {
    this.previewResult = null;
    this.previewSignature = null;
  }

  private buildPreviewSignature(): string {
    const v = this.form.getRawValue();
    return JSON.stringify([
      v.name,
      v.sourceId,
      v.iconCode,
      v.cardSourceId,
      v.calculationDayId,
      v.dateFromFieldId,
      v.dateToFieldId,
      v.calculationTypeId,
      v.sumFieldId,
      v.groupFieldId,
      v.detailFieldIds,
      this.dateRangeMode,
      toIsoDate(this.rangeFrom),
      toIsoDate(this.rangeTo),
      this.filterRoot
    ]);
  }

  private watchPreviewInvalidation(): void {
    this.subscriptions.add(
      this.form.valueChanges.subscribe(() => {
        if (this.previewResult !== null && this.previewSignature !== this.buildPreviewSignature()) {
          this.clearPreview();
        }
      })
    );
  }

  preview(): void {
    if (this.isRangeModeInvalid) {
      this.rangeAttempted = true;
      this.form.controls.dateFromFieldId.markAsTouched();
      this.form.controls.dateToFieldId.markAsTouched();
      this.notifications.error(DATE_RANGE_REQUIRED_MESSAGE);
      return;
    }

    if (this.hasIncompleteFilterCondition) {
      this.notifications.error(FILTER_INCOMPLETE_MESSAGE);
      return;
    }

    this.shouldScrollToPreview = true;
    this.previewing = true;
    this.subscriptions.add(
      this.service.preview(this.buildDraft()).subscribe({
        next: result => {
          this.previewing = false;
          this.previewResult = result;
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

  ngAfterViewChecked(): void {
    this.enforceStoredPeriod();

    if (!this.shouldScrollToPreview || !this.previewSection) {
      return;
    }
    this.shouldScrollToPreview = false;
    this.previewSection.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  private enforceStoredPeriod(): void {
    if (this.editFillVersion === 0 || this.dateRangeMode === 'range' || !this.showPeriodField) {
      return;
    }

    const edit = this.editingMetric;
    if (!edit) {
      return;
    }

    const stored = this.storedCalculationDayId(edit);
    if (stored === null) {
      return;
    }

    const control = this.form.controls.calculationDayId;
    if (control.value === stored) {
      return;
    }

    control.setValue(stored, { emitEvent: false });
    this.applyPeriodRequirement();
    this.syncPeriodSelectControl(stored);
    this.cdr.markForCheck();
  }

  get dialogTitle(): string {
    return this.isEditing ? 'עריכת נתון קיים' : 'יצירת נתון חדש';
  }

  headerTitle = '';

  headerVisible = false;

  get saveLabel(): string {
    return this.isEditing ? 'עדכון נתון' : 'שמירת נתון';
  }

  get isSummaryVisible(): boolean {
    return this.isSumCalculationType(this.toCalculationTypeId(this.form.controls.calculationTypeId.value));
  }

  private isSumCalculationType(calculationTypeId: CalculationTypeId | null): boolean {
    const code = this.calculationTypeCode(calculationTypeId);
    if (code !== null) {
      return code === CALCULATION_SUM;
    }

    const stored = this.pendingEditMetric?.calculationTypeId ?? null;
    return stored !== null
      && calculationTypeId !== null
      && Number(stored) === calculationTypeId
      && this.codeFromLabel(this.pendingEditMetric?.calculationType) === CALCULATION_SUM;
  }

  private sumCalculationTypeId(): CalculationTypeId | null {
    const option = this.calculationTypeOptions.find(item => item.code === CALCULATION_SUM);
    return option ? Number(option.value) : null;
  }

  private calculationTypeCode(calculationTypeId: CalculationTypeId | null): string | null {
    if (calculationTypeId === null) {
      return null;
    }
    return this.calculationTypeOptions.find(option => Number(option.value) === calculationTypeId)?.code
      ?? null;
  }

  get canChooseRange(): boolean {
    return this.createdDateFieldId !== null;
  }

  get calculationTypeChoices(): CalculationTypeChoice[] {
    const current = this.form.controls.calculationTypeId.value;
    const choices = this.calculationTypeOptions.filter(option =>
      option.code === CALCULATION_COUNT
      || option.code === CALCULATION_SUM
      || Number(option.value) === current);

    if (choices.length > 0 || current === null) {
      return choices.map(option => ({ ...option, value: Number(option.value) }));
    }

    const label = this.labelOf(this.calculationTypeOptions, String(current))
      || (this.pendingEditMetric?.calculationType ?? '');
    const code = this.calculationTypeCode(current) ?? this.codeFromLabel(label) ?? CALCULATION_DIRECT;

    return [{ value: current, label: label || String(current), code }];
  }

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

  createdDateFieldId: number | null = null;

  secondaryDateFieldId: number | null = null;

  periodDateFieldId: number | null = null;

  rangeFrom: Date | null = null;

  rangeTo: Date | null = null;

  rangeAttempted = false;

  rangeMinDate: Date | null = null;

  rangeMaxDate: Date | null = null;

  private readonly rangeBoundsCache = new Map<string, { min: Date | null; max: Date | null }>();

  private rangeBoundsRequest?: Subscription;

  private pendingEditRange: { from: string | null; to: string | null } | null = null;

  get periodDateFieldOptions(): DataSourceFieldOption[] {
    return (this.selectedSource?.fields ?? []).filter(field => isDateType(field.dataType));
  }

  onPeriodDateFieldChange(fieldId: number | null): void {
    this.periodDateFieldId = fieldId ?? null;

    if (this.dateRangeMode === 'range') {
      this.form.controls.dateFromFieldId.setValue(this.periodDateFieldId);
      this.form.controls.dateToFieldId.setValue(this.periodDateFieldId);
      this.rangeFrom = null;
      this.rangeTo = null;
      this.loadRangeBounds();
      this.applyPeriodRequirement();
      return;
    }

    this.form.controls.dateFromFieldId.setValue(null, { emitEvent: false });
    this.form.controls.dateToFieldId.setValue(null, { emitEvent: false });
    this.applyPeriodRequirement();
  }

  onRangeFromChange(value: Date | null): void {
    this.applyRangeFrom(value);
    this.rangeAttempted = false;
  }

  onRangeToChange(value: Date | null): void {
    this.applyRangeTo(value);
    this.rangeAttempted = false;
  }

  private applyRangeFrom(value: Date | null): void {
    if (value === null) {
      this.rangeFrom = null;
      return;
    }

    let picked = atMidnight(value);
    if (this.rangeMinDate !== null && picked < this.rangeMinDate) { picked = this.rangeMinDate; }
    if (this.rangeMaxDate !== null && picked > this.rangeMaxDate) { picked = this.rangeMaxDate; }

    this.rangeFrom = picked;
  }

  private applyRangeTo(value: Date | null): void {
    if (value === null) {
      this.rangeTo = null;
      return;
    }

    const picked = atMidnight(value);
    let floor = this.rangeMinDate;
    if (this.rangeFrom !== null && (floor === null || this.rangeFrom > floor)) { floor = this.rangeFrom; }
    let result = picked;
    if (floor !== null && result < floor) { result = floor; }
    if (this.rangeMaxDate !== null && result > this.rangeMaxDate) { result = this.rangeMaxDate; }

    this.rangeTo = result;
  }

  get rangeToMinDate(): Date | null {
    return this.rangeFrom ?? this.rangeMinDate;
  }

  get rangeFromView(): Date {
    return this.rangeFrom ?? this.rangeMinDate ?? new Date();
  }

  get rangeToView(): Date {
    return this.rangeTo ?? this.rangeMaxDate ?? this.rangeFromView;
  }

  get rangeHint(): string {
    if (this.rangeFrom !== null && this.rangeTo !== null && this.rangeFrom > this.rangeTo) {
      return 'תאריך ההתחלה מאוחר מתאריך הסיום';
    }
    return 'יש לבחור תאריך התחלה ותאריך סיום';
  }

  get isRangeLoading(): boolean {
    return this.rangeBoundsRequest !== undefined;
  }

  private loadRangeBounds(): void {
    const sourceId = Number(this.form.controls.sourceId.value);
    const fieldId = this.periodDateFieldId;

    this.rangeBoundsRequest?.unsubscribe();
    this.rangeBoundsRequest = undefined;

    if (!Number.isFinite(sourceId) || fieldId === null) {
      this.rangeMinDate = null;
      this.rangeMaxDate = null;
      this.clampRangeValues();
      return;
    }

    const key = `${sourceId}:${fieldId}`;
    const cached = this.rangeBoundsCache.get(key);
    if (cached !== undefined) {
      this.rangeMinDate = cached.min;
      this.rangeMaxDate = cached.max;
      this.clampRangeValues();
      this.seedRangeDefaults();
      return;
    }

    this.rangeBoundsRequest = this.service.getSourceDateBounds(sourceId, fieldId).subscribe({
      next: bounds => {
        const min = parseIsoDate(bounds.minDate);
        const max = parseIsoDate(bounds.maxDate);
        this.rangeBoundsCache.set(key, { min, max });
        this.rangeMinDate = min;
        this.rangeMaxDate = max;
        this.rangeBoundsRequest = undefined;
        this.clampRangeValues();
        this.seedRangeDefaults();
      },
      error: () => {
        this.rangeBoundsRequest = undefined;
        this.rangeMinDate = null;
        this.rangeMaxDate = null;
      }
    });
  }

  private seedRangeDefaults(): void {
    if (this.dateRangeMode !== 'range') {
      return;
    }

    if (this.rangeFrom !== null && this.rangeTo !== null) {
      this.pendingEditRange = null;
      return;
    }

    const stored = this.pendingEditRange;
    this.rangeFrom = this.clampDate(parseIsoDate(stored?.from), this.rangeMinDate, this.rangeMaxDate) ?? null;
    this.rangeTo = this.clampDate(parseIsoDate(stored?.to), this.rangeMinDate, this.rangeMaxDate) ?? null;
    this.pendingEditRange = null;

    if (this.rangeFrom === null && this.rangeMinDate !== null) {
      this.rangeFrom = this.rangeMinDate;
    }
    if (this.rangeTo === null) {
      this.rangeTo = this.rangeMaxDate ?? this.rangeFrom;
    }
  }

  private clampDate(value: Date | null, min: Date | null, max: Date | null): Date | null {
    if (value === null) {
      return null;
    }

    if (min !== null && value < min) {
      return min;
    }
    if (max !== null && value > max) {
      return max;
    }
    return value;
  }

  private clampRangeValues(): void {
    if (this.rangeFrom !== null && this.rangeMinDate !== null && this.rangeFrom < this.rangeMinDate) {
      this.rangeFrom = null;
    }
    if (this.rangeTo !== null && this.rangeMinDate !== null && this.rangeTo < this.rangeMinDate) {
      this.rangeTo = null;
    }
    if (this.rangeFrom !== null && this.rangeMaxDate !== null && this.rangeFrom > this.rangeMaxDate) {
      this.rangeFrom = null;
    }
    if (this.rangeTo !== null && this.rangeMaxDate !== null && this.rangeTo > this.rangeMaxDate) {
      this.rangeTo = null;
    }
    if (this.rangeFrom !== null && this.rangeTo !== null && this.rangeFrom > this.rangeTo) {
      this.rangeTo = null;
    }
  }

  get dateFieldOptions(): DataSourceFieldOption[] {
    const fields = this.selectedSource?.fields ?? [];
    return [
      ...fields.filter(field => field.fieldId === this.createdDateFieldId),
      ...fields.filter(field => field.fieldId === this.secondaryDateFieldId)
    ];
  }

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
    this.periodDateFieldId = primary;
  }

  get isRangeFieldsInvalid(): boolean {
    if (this.dateRangeMode !== 'range') {
      return false;
    }
    return this.periodDateFieldId === null
      || this.rangeFrom === null
      || this.rangeTo === null;
  }

 
  get isRangeMessageVisible(): boolean {
    return this.isRangeFieldsInvalid && this.rangeAttempted;
  }

  get isRangeModeInvalid(): boolean {
    if (this.dateRangeMode === 'range') {
      return this.isRangeFieldsInvalid;
    }
    const period = this.form.controls.calculationDayId.value;
    return !period || period === DATE_RANGE_IDENTIFIER;
  }

  get isPreviewEnabled(): boolean {
    const c = this.form.controls;
    const requiredFilled =
      c.name.valid &&
      c.sourceId.valid &&
      (!this.isCalculationTypeVisible || c.calculationTypeId.valid) &&
      (!this.isSummaryVisible || c.sumFieldId.valid);

    return requiredFilled && !this.isRangeModeInvalid;
  }

  get calculationDayIdValue(): string | null {
    const current = this.form.controls.calculationDayId.value;
    return current === null || current === '' ? null : current;
  }

  get periodOptions(): LookupOption[] {
    const options = this.rangeOptions.filter(option => option.value !== DATE_RANGE_IDENTIFIER);
    const current = this.calculationDayIdValue;
    if (current === null || options.some(option => option.value === current)) {
      return options;
    }
    return [
      ...options,
      { value: current, label: this.periodLabelFor(this.pendingEditMetric ?? this.editingMetric, current), code: current }
    ];
  }

  private get dateRangeSelected(): boolean {
    return this.form.controls.calculationDayId.value === DATE_RANGE_IDENTIFIER;
  }

  get selectedPeriodOption(): LookupOption | null {
    const current = this.calculationDayIdValue;
    if (current === null) {
      return null;
    }
    return this.periodOptions.find(option => option.value === current) ?? null;
  }

  onPeriodSelect(option: LookupOption | null): void {
    if (option === null) {
      return;
    }
    const control = this.form.controls.calculationDayId;
    control.setValue(option.value);
    control.markAsDirty();
    this.applyPeriodRequirement();
  }

  private watchPeriodChanges(): void {
    this.subscriptions.add(
      this.form.controls.calculationDayId.valueChanges.subscribe(() => {
        this.applyPeriodRequirement();
      })
    );
  }

  onRangeModeChange(mode: DateRangeMode | null): void {
    this.dateRangeMode = mode === 'range' && this.canChooseRange ? 'range' : 'period';
    this.rangeAttempted = false;
    this.pendingEditRange = null;

    if (this.dateRangeMode === 'range') {
      this.form.controls.dateFromFieldId.setValue(this.periodDateFieldId);
      this.form.controls.dateToFieldId.setValue(this.periodDateFieldId);
      this.form.controls.calculationDayId.setValue(null);
      this.loadRangeBounds();
      this.applyPeriodRequirement();
      return;
    }

    this.rangeFrom = null;
    this.rangeTo = null;
    this.rangeMinDate = null;
    this.rangeMaxDate = null;
    this.rangeBoundsRequest?.unsubscribe();
    this.rangeBoundsRequest = undefined;

    this.form.controls.dateFromFieldId.setValue(null);
    this.form.controls.dateToFieldId.setValue(null);
    this.form.controls.calculationDayId.setValue(null);
    this.applyPeriodRequirement();
  }

  private isDirectCalculationType(calculationTypeId: CalculationTypeId | null): boolean {
    return this.calculationTypeCode(calculationTypeId) === CALCULATION_DIRECT;
  }

  private calculationTypeIdForSource(source: DataSource | null = this.selectedSource): CalculationTypeId | null {
    if (source !== null && this.isCalculationTypeVisibleFor(source)) {
      return null;
    }

    const direct = this.calculationTypeOptions.find(option => option.code === CALCULATION_DIRECT);
    return direct ? Number(direct.value) : null;
  }

  get detailFieldOptions(): DataSourceFieldOption[] {
    return (this.selectedSource?.fields ?? []).filter(field => field.isVisible);
  }


  get summaryFields(): DataSourceFieldOption[] {
    return this.selectedSource
      ? this.selectedSource.fields.filter(f => f.isSummable && isNumberType(f.dataType))
      : [];
  }

  get groupByOptions(): Array<{ fieldId: number; label: string }> {
    const fields = this.selectedSource ? this.selectedSource.fields.filter(f => f.isGroupable) : [];
    return [{ fieldId: NO_GROUPING, label: 'ללא קיבוץ' }, ...fields.map(f => ({ fieldId: f.fieldId, label: f.label }))];
  }

  get hasGroupableFields(): boolean {
    return (this.selectedSource?.fields ?? []).some(field => field.isGroupable);
  }

  get showRangeModeField(): boolean {
    return this.isDateSource && this.canChooseRange;
  }

  get showPeriodField(): boolean {
    return this.isDateSource;
  }

  get isFormReadyForRender(): boolean {
    return !this.isEditing || this.editFillVersion > 0;
  }

  get showDateRangeFields(): boolean {
    return this.showRangeModeField && this.dateRangeMode === 'range';
  }

  private get isDateSource(): boolean {
    return this.selectedSource !== null && this.createdDateFieldId !== null;
  }

  get showSumField(): boolean {
    return this.isSummaryVisible;
  }

  get showGroupField(): boolean {
    return this.isRowsSource && this.hasGroupableFields;
  }

  get draftName(): string {
    return this.form.controls.name.value.trim();
  }

  get previewCard(): MetricCard {
    const icon = this.cardIcons.find(o => o.value === this.form.controls.cardSourceId.value)?.icon ?? '';
    const typeId = this.form.controls.calculationTypeId.value;
    const isSum = isSumCalculationType(typeId, this.calculationTypeOptions);

    return {
      key: 'preview',
      title: this.draftName || 'ללא שם',
      icon,
      value: String(this.previewResult?.total ?? 0),
      source: this.selectedSource?.label ?? '',
      calcType: isSum ? CALCULATION_SUM : this.calculationTypeCode(typeId) ?? CALCULATION_COUNT,
      signType: isSum ? '₪' : '',
      hasComparison: false,
      status: 'ok',
      updated: true,
      isError: this.previewResult?.isError === true,
      targetText: this.previewResult?.isError ? this.previewResult.message ?? undefined : undefined
    };
  }

  labelOf(options: LookupOption[], code: string | null): string {
    if (code == null) {
      return '';
    }
    return options.find(option => option.value === code)?.label
      ?? LEGACY_LOOKUP_LABELS[code]
      ?? '';
  }

  get periodLabel(): string {
    const current = this.form.controls.calculationDayId.value;
    if (current === null || current === '') {
      return '';
    }
    const match = this.rangeOptions.find(option => option.value === String(current));
    return match ? match.label : String(current);
  }

  get dateRangeLabel(): string {
    const value = this.form.controls.calculationDayId.value;
    return value === null || value === ''
      ? DASHBOARD_PERIOD_LABEL
      : this.periodLabel;
  }

  get cardIconLabel(): string {
    return this.labelOf(this.cardIcons, this.form.controls.cardSourceId.value);
  }

  get calculationTypeLabel(): string {
    return this.labelOf(this.calculationTypeOptions, String(this.form.controls.calculationTypeId.value ?? ''));
  }

  get calculationTypeLockedLabel(): string {
    const direct = this.calculationTypeOptions.find(option => option.code === CALCULATION_DIRECT);
    return direct ? this.labelOf(this.calculationTypeOptions, direct.value) : '';
  }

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

  toggleAllDetailFields(): void {
    const ids = this.allDetailFieldsSelected
      ? []
      : this.detailFieldOptions.map(field => field.fieldId);
    this.form.controls.detailFieldIds.setValue(ids);
  }

  constructor() {
    this.subscriptions.add(
      this.service.getCurrentDate().subscribe({ next: date => (this.creationDate = date) })
    );
    this.loadLookups();
    this.watchSourceChanges();
    this.watchPeriodChanges();
    this.watchCardSourceChanges();
    this.watchCalculationTypeChanges();
    this.watchPreviewInvalidation();
    this.loadSources();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['visible']?.currentValue === true) {
      this.resetForm();
      this.startMode(this.metric);
    } else if (changes['visible']?.currentValue === false) {
      this.clearPreview();
    } else if (changes['metric']) {
      this.setEditingMetric(this.metric);
      this.tryApplyEditValues();
    }

    if (changes['visible'] || changes['metric']) {
      this.headerTitle = this.dialogTitle;
      this.headerVisible = this.visible;
    }
  }

  private setEditingMetric(metric: MetricListItemDto | null): void {
    this.editingMetricId = metric?.metricId ?? null;
    this.editingMetric = metric ?? null;
    this.editingRowVersion = metric?.rowVersion ?? null;
    this.pendingEditMetric = metric ?? null;
  }

  private startMode(metric: MetricListItemDto | null): void {
    this.sourceRequest?.unsubscribe();
    this.requestedSourceId = null;
    this.setEditingMetric(metric);
    // בכרטיס רשומה קיימת ייתכן שהוגדר sourceId זהה לזה של הרשומה הקודמת, ולכן
    // יש לאפס כדי שוודא-טעינת המקור תריץ בפועל את המילוי מחדש.
    if (metric?.sourceId != null) {
      this.lastSourceId = null;
    }

    this.reloadLookups();
    this.tryApplyEditValues();
  }

  ngOnDestroy(): void {
    this.clearFilterValueCaches();
    this.subscriptions.unsubscribe();
  }

  private loadLookups(forceReload = false): void {
    this.subscriptions.add(
      this.service.getCalculationPeriods(forceReload).subscribe({
        next: periods => {
          this.rangeOptions = periods;
          // לא לשחזר את התקופה כאן: selectedSource טרם נטען וה-dateRangeMode עדיין
          // בברירת מחדל ('period'), מה שמונע זיהוי נכון של רשומות טווח. השחזור
          // מתבצע ב-applyDefaultsAfterSourceSelected / tryApplyEditValues, אחרי
          // טעינת המקור — שם גם ה-<p-select> מקבל את האופציות דרך [ngModel].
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
          const edit = this.pendingEditMetric ?? this.editingMetric;
          this.calculationTypeOptions = types;
          this.ensureCalculationTypeOption(edit?.calculationTypeId, edit?.calculationType);
          this.applyCalculationType(this.isEditing
            ? this.toCalculationTypeId(edit?.calculationTypeId)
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
          this.filterRoot = cloneFilterNode(this.filterRoot) as FilterGroup | null;
        },
        error: (error: unknown) => this.notifications.errorFromServer(error, 'טעינת אופרטורי הסינון נכשלה')
      })
    );
  }

  private reloadLookups(): void {
    if (!this.isEditing) {
      return;
    }
    this.loadLookups(true);
    this.loadSources(true);
  }


  private watchCardSourceChanges(): void {
    this.subscriptions.add(
      this.form.controls.cardSourceId.valueChanges.subscribe(iconCode => {
        this.form.controls.iconCode.setValue(iconCode, { emitEvent: false });
      })
    );
  }

  private applyPeriodRequirement(): void {
    const control = this.form.controls.calculationDayId;
    if (this.dateRangeMode === 'period' && this.showPeriodField) {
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
    if (this.pendingEditMetric !== null) {
      return;
    }
    if (this.sources.length === 0 || this.form.controls.sourceId.value !== null) {
      return;
    }
    this.form.controls.sourceId.setValue(this.sources[0].value);
  }

  private ensureSourceLoaded(sourceId: number): void {
    if (this.selectedSource?.sourceId === sourceId) {
      return;
    }

    if (this.sourceRequest && !this.sourceRequest.closed) {
      if (this.requestedSourceId === sourceId) {
        return;
      }
      this.sourceRequest.unsubscribe();
    }

    this.requestedSourceId = sourceId;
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

        if (this.pendingEditMetric !== null) {
          this.tryApplyEditValues();
        }
        if (sourceId === null) {
          this.selectedSource = null;
          this.createdDateFieldId = null;
          this.secondaryDateFieldId = null;
          this.periodDateFieldId = null;
          this.resetDependentFields();
          return;
        }
        if (this.selectedSource !== null && this.selectedSource.sourceId === Number(sourceId)) {
          return;
        }

        this.selectedSource = null;
        this.createdDateFieldId = null;
        this.secondaryDateFieldId = null;
        this.periodDateFieldId = null;
        this.resetDependentFields();

        this.sourceRequest?.unsubscribe();
        this.sourceRequest =
          this.service.getSourceFields(Number(sourceId)).subscribe({
            next: source => {
              this.selectedSource = source;
              this.resolveDateFields();
              this.applyDefaultsAfterSourceSelected(source);
              this.tryApplyEditValues();
            },
            error: (error: unknown) => this.notifications.errorFromServer(error, 'טעינת שדות המקור נכשלה')
          });
      })
    );
  }

  private resolveStoredPeriodValue(
    storedId: number | null | undefined,
    fallbackId: number | null | undefined = null
  ): string | null {
    const stored = storedId == null ? null : String(storedId);
    if (stored !== null) {
      return stored;
    }
    const fallback = fallbackId == null ? null : String(fallbackId);
    return fallback;
  }

  private resolveStoredPeriodField(storedFieldId: number | null): number | null {
    const fields = this.selectedSource?.fields ?? [];
    const exists = (fieldId: number | null): fieldId is number =>
      fieldId !== null && fields.some(field => field.fieldId === fieldId);
    return exists(storedFieldId)
      ? storedFieldId
      : exists(this.createdDateFieldId) ? this.createdDateFieldId : this.periodDateFieldId;
  }

  private watchCalculationTypeChanges(): void {
    this.subscriptions.add(
      this.form.controls.calculationTypeId.valueChanges.subscribe(type => {
        this.applyCalculationType(type);
      })
    );
  }

  private storedCalculationDayId(edit: MetricListItemDto | null): string | null {
    if (!edit) {
      return null;
    }

    if (edit.dataRangingType != null) {
      const raw = String(edit.dataRangingType);
      const byValue = this.rangeOptions.find(option => option.value === raw);
      if (byValue) {
        return byValue.value;
      }
      const byCode = this.rangeOptions.find(option => option.code === raw);
      if (byCode) {
        return byCode.value;
      }
      return raw;
    }

    const fromName = this.periodIdFromName(edit.calculationPeriodName);
    return fromName === null ? null : String(fromName);
  }

  private periodIdFromName(name: string | null | undefined): number | null {
    if (!name) {
      return null;
    }
    const match = this.rangeOptions.find(option => option.label === name);
    return match ? Number(match.value) : null;
  }

  private periodLabelFor(edit: MetricListItemDto | null, stored: string): string {
    const known = this.rangeOptions.find(option => option.value === stored)?.label;
    if (known) {
      return known;
    }
    const fromServer = edit?.calculationPeriodName;
    if (fromServer) {
      return fromServer;
    }
    return stored;
  }

  private restoreStoredCalculationDay(edit: MetricListItemDto | null): void {
    if (this.dateRangeMode === 'range') {
      return;
    }
    const stored = this.storedCalculationDayId(edit);
    if (stored === null) {
      return;
    }
    this.applyStoredPeriodOption(stored, edit);
    this.dateRangeMode = 'period';
    this.form.controls.calculationDayId.setValue(stored, { emitEvent: false });
    this.applyPeriodRequirement();
  }


  private applyStoredPeriodOption(stored: string, edit: MetricListItemDto | null): void {
    if (this.rangeOptions.some(option => option.value === stored)) {
      return;
    }
    this.rangeOptions = [
      ...this.rangeOptions,
      {
        value: stored,
        label: this.periodLabelFor(edit, stored),
        code: stored
      }
    ];
  }

  onCalculationDayChange(value: unknown): void {
    const normalized = this.normalizePeriodValue(value);
    const control = this.form.controls.calculationDayId;
    if (control.value === normalized) {
      return;
    }
    control.setValue(normalized);
    control.markAsDirty();
    this.applyPeriodRequirement();
  }

  private normalizePeriodValue(value: unknown): string | null {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    if (typeof value === 'string') {
      return value;
    }
    if (typeof value === 'number') {
      return String(value);
    }
    if (typeof value === 'object') {
      const option = value as Partial<LookupOption>;
      return option.value === null || option.value === undefined ? null : String(option.value);
    }
    return null;
  }

  private restoreStoredSumField(typeId: CalculationTypeId | null, storedSumFieldId: number | null | undefined): void {
    if (storedSumFieldId == null || !this.isSumCalculationType(typeId)) {
      return;
    }

    const exists = (this.selectedSource?.fields ?? []).some(field => field.fieldId === storedSumFieldId);
    if (exists) {
      this.form.controls.sumFieldId.setValue(storedSumFieldId, { emitEvent: false });
    }
  }


  
  private applyDefaultsAfterSourceSelected(source: DataSource): void {
    const edit = this.pendingEditMetric ?? this.editingMetric;

    if (edit) {
      const storedPeriod = this.storedCalculationDayId(edit);
      const storedRangeFieldId = edit.dateFromFieldId ?? edit.dateToFieldId ?? null;
      const hasStoredRange = storedPeriod === null
        && (storedRangeFieldId != null || edit.dateFieldId != null);
      this.dateRangeMode = hasStoredRange ? 'range' : 'period';
      this.periodDateFieldId = this.resolveStoredPeriodField(storedRangeFieldId ?? edit.dateFieldId ?? null);
      this.form.patchValue({
        calculationDayId: this.dateRangeMode === 'period' ? storedPeriod : null,
        dateFromFieldId: this.dateRangeMode === 'range'
          ? this.resolveStoredPeriodField(edit.dateFromFieldId ?? null)
          : null,
        dateToFieldId: this.dateRangeMode === 'range'
          ? this.resolveStoredPeriodField(edit.dateToFieldId ?? null)
          : null,
        groupFieldId: edit.groupFieldId ?? NO_GROUPING,
        sumFieldId: edit.sumFieldId ?? null,
        detailFieldIds: (edit.detailFieldIds ?? []).filter(fieldId =>
          source.fields.some(field => field.fieldId === fieldId))
      }, { emitEvent: false });
      this.applyPeriodRequirement();
      if (this.dateRangeMode === 'range') {
        this.pendingEditRange = edit.dateFromValue || edit.dateToValue
          ? { from: edit.dateFromValue ?? null, to: edit.dateToValue ?? null }
          : null;
        this.loadRangeBounds();
      }
    } else {
      if (!this.canChooseRange) {
        this.dateRangeMode = 'period';
      }
      this.rangeFrom = null;
      this.rangeTo = null;
      this.form.patchValue({
        calculationDayId: null,
        dateFromFieldId: null,
        dateToFieldId: null,
        groupFieldId: NO_GROUPING,
        sumFieldId: null,
        detailFieldIds: source.fields
          .filter(f => f.isVisible)
          .slice(0, DEFAULT_DETAIL_FIELD_COUNT)
          .map(f => f.fieldId)
      });
      this.applyPeriodRequirement();
      this.applyCalculationType(this.calculationTypeIdForSource(source));
      return;
    }

    this.applyCalculationType(this.toCalculationTypeId(edit.calculationTypeId));
  }

  private ensureCalculationTypeOption(value: number | null | undefined, label: string | null | undefined): void {
    const typeId = this.toCalculationTypeId(value);
    if (typeId === null || this.calculationTypeOptions.some(option => Number(option.value) === typeId)) {
      return;
    }
    const code = this.codeFromLabel(label);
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

  private toCalculationTypeId(value: CalculationTypeId | string | number | null | undefined): CalculationTypeId | null {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    const parsed = Number(value);
    return Number.isNaN(parsed) ? null : parsed;
  }

  private applyCalculationType(calculationTypeId: CalculationTypeId | string | number | null): void {
    const typeId = this.toCalculationTypeId(calculationTypeId);

    if (this.form.controls.calculationTypeId.value !== typeId) {
      this.form.controls.calculationTypeId.setValue(typeId, { emitEvent: false });
    }

    const sumControl = this.form.controls.sumFieldId;
    const groupControl = this.form.controls.groupFieldId;

    const typesLoaded = this.calculationTypeOptions.length > 0;
    const isSum = this.isRowsSource && this.isSumCalculationType(typeId);

    if (isSum) {
      sumControl.setValidators([Validators.required]);
    } else if (typesLoaded) {
      sumControl.setValidators([]);
      sumControl.updateValueAndValidity({ emitEvent: false });
      if (typeId !== null) {
        sumControl.setValue(null, { emitEvent: false });
      }
    }
    sumControl.updateValueAndValidity({ emitEvent: false });

    if (this.isDirectCalculationType(typeId) && groupControl.value !== NO_GROUPING) {
      groupControl.setValue(NO_GROUPING, { emitEvent: false });
    }

    if (this.isScalarSource) {
      this.filterRoot = null;
    }

    this.applyDetailFieldRequirement();
    this.applyControlLockState();
    this.form.controls.calculationTypeId.updateValueAndValidity({ emitEvent: false });
  }

  private applyControlLockState(): void {
    if (this.selectedSource === null) {
      return;
    }

    this.setControlEnabled('calculationTypeId', this.isCalculationTypeVisible);
    this.setControlEnabled('sumFieldId', this.isSummaryVisible);
    this.setControlEnabled('detailFieldIds', !this.isScalarSource);
  }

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

    const controlEnabled = !this.isScalarSource;
    if (control.disabled && controlEnabled) {
      control.enable({ emitEvent: false });
    }

    if (this.isRowsSource) {
      control.setValidators([atLeastOneItemValidator]);
    } else {
      if (control.value.length > 0) {
        control.setValue([], { emitEvent: false });
      }
      control.clearValidators();
    }
    control.updateValueAndValidity({ emitEvent: false });
    this.setControlEnabled('detailFieldIds', !this.isScalarSource);
  }


  private resetDependentFields(): void {
    this.dateRangeMode = 'period';
    this.filterRoot = null;
    this.form.patchValue(
      {
        sumFieldId: null,
        groupFieldId: NO_GROUPING,
        calculationDayId: null,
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
    this.headerTitle = this.dialogTitle;
    this.sourceRequest?.unsubscribe();
    this.editingMetric = null;
    this.selectedSource = null;
    this.lastSourceId = null;
    this.dateRangeMode = 'period';
    this.createdDateFieldId = null;
    this.secondaryDateFieldId = null;
    this.periodDateFieldId = null;
    this.clearPreview();
    this.editingMetricId = null;
    this.editingRowVersion = null;
    this.pendingEditMetric = null;
    this.editFillVersion = 0;
    this.filterRoot = null;
    this.clearFilterValueCaches();
    this.filterDateBoundsLoads.forEach(sub => sub.unsubscribe());
    this.filterDateBoundsLoads.clear();
    this.filterDateCache.clear();
    this.form.reset({
      name: '',
      sourceId: null,
      cardSourceId: null,
      iconCode: null,
      calculationDayId: null,
      dateFromFieldId: null,
      dateToFieldId: null,
      calculationTypeId: null,
      sumFieldId: null,
      groupFieldId: NO_GROUPING,
      detailFieldIds: [],
      displayInDashboard: true
    });
    this.applyCalculationType(this.form.controls.calculationTypeId.value);
    this.applyPeriodRequirement();
  }

 
  private tryApplyEditValues(): void {
    const edit = this.pendingEditMetric;
    if (!edit) {
      return;
    }

    if (this.sources.length === 0) {
      return;
    }

    const sourceId = edit.sourceId == null ? null : String(edit.sourceId);
    if (sourceId === null) {
      this.pendingEditMetric = null;
      return;
    }

    if (!this.sources.some(option => option.value === sourceId)) {
      this.notifications.error('מקור הנתונים של הנתון אינו זמין — לא ניתן להציג את פרטיו');
      this.pendingEditMetric = null;
      return;
    }

    if (this.form.controls.sourceId.value !== sourceId) {
      this.lastSourceId = sourceId;
      this.form.controls.sourceId.setValue(sourceId, { emitEvent: false });
    }

    if (!this.selectedSource || this.selectedSource.sourceId !== Number(sourceId)) {
      this.ensureSourceLoaded(Number(sourceId));
      return;
    }

    this.clearFilterValueCaches();

    this.form.patchValue({
      name: edit.metricName ?? '',
      calculationTypeId: this.toCalculationTypeId(edit.calculationTypeId),
      groupFieldId: edit.groupFieldId ?? NO_GROUPING,
      sumFieldId: edit.sumFieldId ?? null,
      cardSourceId: this.cardIcons.length === 0
        ? edit.iconCode ?? null
        : this.cardIcons.some(option => option.value === edit.iconCode)
          ? edit.iconCode ?? null
          : this.form.controls.cardSourceId.value,
      iconCode: edit.iconCode ?? null,
      detailFieldIds: this.isRowsSource
        ? (edit.detailFieldIds ?? []).filter(fieldId =>
            this.selectedSource!.fields.some(field => field.fieldId === fieldId))
        : [],
      displayInDashboard: edit.isActive ?? true
    }, { emitEvent: false });

    const storedTypeId = this.toCalculationTypeId(edit.calculationTypeId);
    this.applyCalculationType(storedTypeId);

    this.restoreStoredSumField(storedTypeId, edit.sumFieldId ?? null);

    this.restoreStoredRangeFields(edit);
    this.restoreStoredCalculationDay(edit);
    this.restoreStoredFilter(edit);
    this.ensureFilterValueOptions();
    this.restoreStoredPeriod(edit);
    this.applyPeriodRequirement();


    if (this.selectedSource && this.selectedSource.sourceId === Number(sourceId)) {
      this.pendingEditMetric = this.isEditing ? null : this.pendingEditMetric;
    }

    this.finalizeEditFill();
  }

  private restoreStoredPeriod(edit: MetricListItemDto): void {
    if (this.dateRangeMode === 'range') {
      return;
    }
    const stored = this.storedCalculationDayId(edit);
    if (stored === null) {
      return;
    }
    this.applyStoredPeriodOption(stored, edit);
    const control = this.form.controls.calculationDayId;
    if (control.value !== stored) {
      control.setValue(stored, { emitEvent: false });
    }
  }

  private finalizeEditFill(): void {
    if (!this.selectedSource || this.selectedSource.sourceId !== Number(this.form.controls.sourceId.value)) {
      return;
    }

    const control = this.form.controls.calculationDayId;
    const expected = control.value;

    this.syncPeriodSelectControl(expected);
    this.editFillVersion += 1;
    this.cdr.markForCheck();
  }

  private syncPeriodSelectControl(expected: string | null): void {
    const host = document.getElementById('eRange')?.closest('p-select') as
      | (HTMLElement & { writeValue?: (value: unknown) => void })
      | null;
    if (!host) {
      return;
    }

    const instance = (window as unknown as { ng?: { getComponent?: (el: Element) => unknown } })
      .ng?.getComponent?.(host) as { writeValue?: (value: unknown) => void } | undefined;
    if (!instance || typeof instance.writeValue !== 'function') {
      return;
    }
    instance.writeValue(expected);

    const control = this.form.controls.calculationDayId;
    if (control.value !== expected) {
      control.setValue(expected, { emitEvent: false });
    }
  }

  private restoreStoredRangeFields(edit: MetricListItemDto): void {
    const storedPeriod = this.storedCalculationDayId(edit);
    const storedRangeFieldId = edit.dateFromFieldId ?? edit.dateToFieldId ?? null;
    const hasStoredRange = storedPeriod === null
      && (storedRangeFieldId !== null || edit.dateFieldId !== null);

    this.dateRangeMode = hasStoredRange ? 'range' : 'period';
    this.periodDateFieldId = this.resolveStoredPeriodField(storedRangeFieldId ?? edit.dateFieldId ?? null);

    if (!hasStoredRange) {
      return;
    }

    this.form.patchValue(
      {
        dateFromFieldId: this.resolveStoredPeriodField(edit.dateFromFieldId ?? null),
        dateToFieldId: this.resolveStoredPeriodField(edit.dateToFieldId ?? null)
      },
      { emitEvent: false }
    );
    this.pendingEditRange = edit.dateFromValue || edit.dateToValue
      ? { from: edit.dateFromValue ?? null, to: edit.dateToValue ?? null }
      : null;
    this.loadRangeBounds();
  }

  private restoreStoredFilter(edit: MetricListItemDto): void {
    this.filterRoot = toFilterRoot(edit.filters ?? null);
    this.ensureFilterValueOptions();
  }

  isFieldInvalid(controlName: keyof typeof this.form.controls): boolean {
    const control = this.form.controls[controlName];
    return control.invalid && (control.dirty || control.touched);
  }

  get isDetailFieldsInvalid(): boolean {
    const control = this.form.controls.detailFieldIds;
    return this.isRowsSource && control.invalid && (control.dirty || control.touched);
  }

  get isScalarSource(): boolean {
    return (this.selectedSource?.outputType ?? '').trim().toUpperCase() === OUTPUT_TYPE_SCALAR;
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
    return (this.selectedSource?.fields ?? []).filter(field => field.isFilterable === true);
  }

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

  addFilterGroup(group: FilterGroup): void {
    const next = cloneFilterNode(this.filterRoot) as FilterGroup | null;
    const target = next ? findFilterGroup(next, group.id) : null;
    if (!next || !target || filterDepthOf(next, group.id) >= MAX_FILTER_DEPTH) {
      return;
    }
    target.children = [...target.children, newFilterGroup()];
    this.filterRoot = next;
  }

  removeFilterNode(node: FilterNode): void {
    const next = cloneFilterNode(this.filterRoot) as FilterGroup | null;
    if (!next) {
      return;
    }
    if (next.id === node.id) {
      this.filterRoot = { kind: 'group', id: next.id, logic: next.logic, children: [newFilterCondition()] };
      return;
    }
    if (!removeFromFilterTree(next, node.id)) {
      return;
    }
    this.filterRoot = normalizeFilterRoot(pruneEmptyFilterGroups(next));
  }

  setFilterLogic(group: FilterGroup, logic: FilterLogic): void {
    this.updateFilterGroup(group, target => {
      target.logic = logic === 'OR' ? 'OR' : 'AND';
    });
  }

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

    if (field !== null && (field.filterInputType ?? '').toUpperCase() === FILTER_INPUT_LIST) {
      this.loadFilterValueOptions(field.fieldId);
    }
  }

  filterOperatorOptions(condition: FilterCondition): FilterOperator[] {
    const field = this.filterFieldOf(condition.fieldId);
    const allowed = this.filterOperators.filter(operator =>
      this.isFilterOperatorAllowed(operator, field));

    const current = this.operatorOptionOf(condition.operator);
    if (!current) {
      return allowed;
    }

    if (allowed.some(operator =>
      (operator.code ?? '').toUpperCase() === current.code.toUpperCase())) {
      return allowed;
    }

    return [...allowed, current];
  }

  private isFilterOperatorAllowed(operator: FilterOperator, field: DataSourceField | null): boolean {
    if (!operator.needsValue) {
      return field?.isNullable === true;
    }

    const inputType = filterInputTypeOf(field);
    if (inputType === null) {
      return true;
    }

    const declared = operator.inputTypes;
    return declared === undefined || declared.includes(inputType);
  }

  setFilterOperator(group: FilterGroup, condition: FilterCondition, code: string | null): void {
    const operator = code === null ? null : this.operatorOptionOf(code);
    this.updateFilterCondition(group, condition, updated => {
      updated.operator = operator?.code ?? '';
      if (!operator?.needsValue) {
        updated.value = null;
        updated.values = [];
      } else if (operator.isMultiValue) {
        updated.value = null;
      } else {
        updated.values = [];
      }
    });
  }

  setFilterValue(group: FilterGroup, condition: FilterCondition, value: unknown): void {
    const text = value instanceof Date ? toIsoDate(value) : value == null ? null : String(value);
    this.updateFilterCondition(group, condition, updated => {
      updated.value = text;
    });
  }

  setFilterValues(group: FilterGroup, condition: FilterCondition, values: unknown): void {
    this.updateFilterCondition(group, condition, updated => {
      updated.values = Array.isArray(values) ? values.map(value => String(value)) : [];
    });
  }

  setFilterValuesText(group: FilterGroup, condition: FilterCondition, text: string | null): void {
    const values = (text ?? '')
      .split(',')
      .map(value => value.trim())
      .filter(value => value.length > 0);
    this.updateFilterCondition(group, condition, updated => {
      updated.values = values;
    });
  }

  filterValuesText(condition: FilterCondition): string {
    return (condition.values ?? []).join(', ');
  }

  filterNeedsValue(condition: FilterCondition): boolean {
    return this.filterOperatorOf(condition)?.needsValue === true;
  }

  isFilterMultiValue(condition: FilterCondition): boolean {
    return this.filterIsMultiValue(condition);
  }

  private filterIsMultiValue(condition: FilterCondition): boolean {
    return this.filterOperatorOf(condition)?.isMultiValue === true;
  }

  isFilterDateField(condition: FilterCondition): boolean {
    const field = this.filterFieldOf(condition.fieldId);
    if (field === null) {
      return false;
    }

    if ((field.filterInputType ?? '').trim().toUpperCase() === FILTER_INPUT_LIST) {
      return false;
    }

    return isDateType(field.dataType);
  }

  isFilterListField(condition: FilterCondition): boolean {
    return (this.filterFieldOf(condition.fieldId)?.filterInputType ?? '').toUpperCase() === FILTER_INPUT_LIST;
  }

  filterValueOptionsOf(condition: FilterCondition): FilterValueOption[] {
    return condition.fieldId === null
      ? []
      : this.filterValueOptions.get(condition.fieldId) ?? [];
  }

  isFilterValueOptionsLoading(condition: FilterCondition): boolean {
    return condition.fieldId !== null && this.filterValueLoads.has(condition.fieldId);
  }

  isFilterMaxDepth(group: FilterGroup): boolean {
    return this.filterRoot === null || filterDepthOf(this.filterRoot, group.id) >= MAX_FILTER_DEPTH;
  }

  filterFieldOf(fieldId: number | null): DataSourceField | null {
    if (fieldId === null) {
      return null;
    }
    const fields = this.selectedSource?.fields ?? [];
    return fields.find(field => field.fieldId === fieldId) ?? null;
  }

  filterDateValue(condition: FilterCondition): Date | null {
    const iso = condition.value;
    if (!iso) {
      this.filterDateCache.delete(condition.id);
      return null;
    }
    const cached = this.filterDateCache.get(condition.id);
    if (cached !== undefined && cached.iso === iso) {
      return cached.date;
    }
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    if (!match) {
      this.filterDateCache.delete(condition.id);
      return null;
    }
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    this.filterDateCache.set(condition.id, { iso, date });
    return date;
  }

  filterDateMin(condition: FilterCondition): Date | null {
    return this.filterDateBoundsFor(condition.fieldId).min;
  }

  filterDateMax(condition: FilterCondition): Date | null {
    return this.filterDateBoundsFor(condition.fieldId).max;
  }

  filterDateDefault(condition: FilterCondition): Date {
    const current = this.filterDateValue(condition);
    if (current !== null) {
      return current;
    }
    const bounds = this.filterDateBoundsFor(condition.fieldId);
    return bounds.min ?? bounds.max ?? new Date();
  }

  private filterDateBoundsFor(fieldId: number | null): { min: Date | null; max: Date | null } {
    if (fieldId === null || this.filterFieldOf(fieldId) === null) {
      return { min: null, max: null };
    }
    const sourceId = this.selectedSource?.sourceId;
    if (sourceId === undefined || sourceId === null) {
      return { min: null, max: null };
    }
    const key = `${sourceId}:${fieldId}`;
    const cached = this.filterDateBounds.get(key);
    if (cached !== undefined) {
      return cached;
    }
    if (!this.filterDateBoundsLoads.has(key)) {
      const sub = this.service.getSourceDateBounds(sourceId, fieldId).subscribe({
        next: bounds => {
          const min = parseIsoDate(bounds.minDate);
          const max = parseIsoDate(bounds.maxDate);
          if (min !== null || max !== null) {
            this.filterDateBounds.set(key, { min, max });
          }
          this.filterDateBoundsLoads.delete(key);
          this.cdr.markForCheck();
        },
        error: () => {
          this.filterDateBoundsLoads.delete(key);
        }
      });
      this.filterDateBoundsLoads.set(key, sub);
      this.subscriptions.add(sub);
    }
    return { min: null, max: null };
  }

  get hasIncompleteFilterCondition(): boolean {
    return collectFilterConditions(this.filterRoot).some(condition => {
      if (condition.fieldId === null || !condition.operator) {
        return true;
      }
      if (!this.filterNeedsValue(condition)) {
        return false;
      }
      if (this.filterIsMultiValue(condition)) {
        return !Array.isArray(condition.values) || condition.values.length === 0;
      }
      return condition.value === null || String(condition.value).trim() === '';
    });
  }

  isFilterGroup = (node: FilterNode): node is FilterGroup => node.kind === 'group';

  trackFilterNode = (_index: number, node: FilterNode): number => node.id;

  private operatorOptionOf(code: string | null | undefined): FilterOperator | null {
    const normalized = (code ?? '').trim();
    if (!normalized) {
      return null;
    }

    const known = this.filterOperators.find(operator =>
      (operator.code ?? '').toUpperCase() === normalized.toUpperCase());

    if (known) {
      return known;
    }

    return {
      code: normalized,
      label: normalized,
      needsValue: true,
      isMultiValue: false
    };
  }

  private filterOperatorOf(condition: FilterCondition): FilterOperator | null {
    return this.operatorOptionOf(condition.operator);
  }

  private loadFilterValueOptions(fieldId: number): void {
    if ((this.filterValueOptions.get(fieldId) ?? []).length > 0 || this.filterValueLoads.has(fieldId)) {
      return;
    }

    if (this.isDynamicFilterListField(fieldId)) {
      this.initFilterValueSearch(fieldId);
      this.prefillFilterValueSearch(fieldId);
      return;
    }

    this.fetchFilterValueOptions(fieldId, undefined, 0, false);
  }

  private fetchFilterValueOptions(
    fieldId: number, search: string | undefined, page: number, append: boolean): void {
    this.filterValueLoads.add(fieldId);
    this.filterValueErrors.delete(fieldId);

    this.subscriptions.add(
      this.service.getFilterValueOptions(fieldId, search, page)
        .pipe(finalize(() => this.filterValueLoads.delete(fieldId)))
        .subscribe({
          next: options => {
            const merged = append
              ? mergeFilterValueOptions(this.filterValueOptions.get(fieldId) ?? [], options)
              : mergeFilterValueOptions(this.selectedFilterValues(fieldId), options);
            this.filterValueOptions.set(fieldId, merged);
            this.filterValuePages.set(fieldId, page);
            this.filterValueHasMore.set(fieldId, options.length === FILTER_VALUE_PAGE_SIZE);
            this.filterValueErrors.delete(fieldId);
          },
          error: (error: unknown) => {
            this.filterValueErrors.add(fieldId);
            this.notifications.errorFromServer(error, 'טעינת ערכי הסינון נכשלה');
          }
        })
    );
  }

  private initFilterValueSearch(fieldId: number): void {
    if (this.filterValueSearchTriggers.has(fieldId)) {
      return;
    }

    const trigger = new Subject<string>();
    this.filterValueSearchTriggers.set(fieldId, trigger);

    const sub = trigger.pipe(
      debounceTime(300),
      switchMap(search => {
        this.filterValueLoads.add(fieldId);
        this.filterValueErrors.delete(fieldId);
        return this.service.getFilterValueOptions(fieldId, search, 0)
          .pipe(finalize(() => this.filterValueLoads.delete(fieldId)));
      })
    ).subscribe({
      next: options => {
        this.filterValueOptions.set(fieldId, mergeFilterValueOptions(this.selectedFilterValues(fieldId), options));
        this.filterValuePages.set(fieldId, 0);
        this.filterValueHasMore.set(fieldId, options.length === FILTER_VALUE_PAGE_SIZE);
        this.filterValueErrors.delete(fieldId);
      },
      error: (error: unknown) => {
        this.filterValueErrors.add(fieldId);
        this.notifications.errorFromServer(error, 'טעינת ערכי הסינון נכשלה');
      }
    });

    this.filterValueSearchSubs.set(fieldId, sub);
  }

  private selectedFilterValues(fieldId: number): FilterValueOption[] {
    const selected = new Set<string>();
    for (const condition of collectFilterConditions(this.filterRoot)) {
      if (condition.fieldId !== fieldId) {
        continue;
      }
      if (condition.value) {
        selected.add(condition.value);
      }
      for (const value of condition.values) {
        selected.add(value);
      }
    }

    const known = this.filterValueOptions.get(fieldId) ?? [];
    return [...selected].map(value =>
      known.find(option => option.value === value) ?? { value, label: value });
  }

  onFilterValueSearch(condition: FilterCondition, search: string | null): void {
    if (condition.fieldId === null) {
      return;
    }

    const normalized = (search ?? '').trim();
    this.filterValueSearches.set(condition.fieldId, normalized);

    if (normalized.length < 2) {
      this.filterValueOptions.set(condition.fieldId, this.selectedFilterValues(condition.fieldId));
      this.filterValuePages.set(condition.fieldId, 0);
      this.filterValueHasMore.set(condition.fieldId, false);
      return;
    }

    this.initFilterValueSearch(condition.fieldId);
    this.filterValueSearchTriggers.get(condition.fieldId)?.next(normalized);
  }

  filterValueSearchOf(condition: FilterCondition): string {
    return condition.fieldId === null ? '' : this.searchOfField(condition.fieldId);
  }

  private searchOfField(fieldId: number): string {
    return (this.filterValueSearches.get(fieldId) ?? '').trim();
  }

  canLoadMoreFilterValues(condition: FilterCondition): boolean {
    if (condition.fieldId === null) {
      return false;
    }

    return this.filterValueHasMore.get(condition.fieldId) === true
      && this.searchOfField(condition.fieldId).length >= 2;
  }

  loadMoreFilterValues(condition: FilterCondition): void {
    if (condition.fieldId === null || this.filterValueLoads.has(condition.fieldId)) {
      return;
    }

    const search = this.searchOfField(condition.fieldId);
    if (search.length < 2) {
      return;
    }

    const page = (this.filterValuePages.get(condition.fieldId) ?? 0) + 1;
    this.fetchFilterValueOptions(condition.fieldId, search, page, true);
  }

  private prefillFilterValueSearch(fieldId: number): void {
    if (!this.isDynamicFilterListField(fieldId) || this.searchOfField(fieldId).length >= 2) {
      return;
    }

    this.initFilterValueSearch(fieldId);
    this.filterValueSearchTriggers.get(fieldId)?.next(' ');
  }

  private clearFilterValueCaches(): void {
    this.filterValueOptions.clear();
    this.filterValueLoads.clear();
    this.filterValueErrors.clear();
    this.filterValuePages.clear();
    this.filterValueHasMore.clear();
    this.filterValueSearches.clear();
    this.filterValueSearchSubs.forEach(sub => sub.unsubscribe());
    this.filterValueSearchSubs.clear();
    this.filterValueSearchTriggers.clear();
  }

  isDynamicFilterListField(fieldId: number): boolean {
    const field = this.filterFieldOf(fieldId);
    return field !== null
      && (field.filterInputType ?? '').toUpperCase() === FILTER_INPUT_LIST
      && (field.valueSource ?? '').toUpperCase() !== 'FIXED';
  }

  hasFilterValueOptionsError(condition: FilterCondition): boolean {
    return condition.fieldId !== null
      && this.filterValueErrors.has(condition.fieldId)
      && (this.filterValueOptions.get(condition.fieldId) ?? []).length === 0;
  }

  retryFilterValueOptions(condition: FilterCondition): void {
    if (condition.fieldId === null) {
      return;
    }

    if (this.isDynamicFilterListField(condition.fieldId)) {
      const search = this.searchOfField(condition.fieldId);
      if (search.length >= 2) {
        this.filterValueSearchTriggers.get(condition.fieldId)?.next(search);
      }
      return;
    }

    this.loadFilterValueOptions(condition.fieldId);
  }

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
    const target = findFilterGroup(next, group.id);
    if (!target) {
      return;
    }
    mutate(target);
    this.filterRoot = next;
  }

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

  
  save(): void {
    if (this.isRangeModeInvalid) {
      this.rangeAttempted = true;
      this.form.controls.dateFromFieldId.markAsTouched();
      this.form.controls.dateToFieldId.markAsTouched();
      this.notifications.error(DATE_RANGE_REQUIRED_MESSAGE);
      return;
    }

    if (!this.form.valid) {
      if (this.onlyDetailFieldsInvalid()) {
        this.notifications.error(DETAIL_FIELDS_REQUIRED_MESSAGE);
      } else {
        this.reportIncompleteForm();
      }
      return;
    }

    if (this.hasIncompleteFilterCondition) {
      this.notifications.error(FILTER_INCOMPLETE_MESSAGE);
      return;
    }

    this.saving = true;

    const metricId = this.editingMetricId;
    if (metricId !== null) {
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

  cancel(): void {
    this.visible = false;
    this.visibleChange.emit(false);
  }

  private buildDraft(): MetricDraft {
    const value = this.form.getRawValue();
    const isRange = this.dateRangeMode === 'range';
    const isRows = this.isRowsSource;

    return {
      name: value.name.trim(),
      sourceId: value.sourceId === null ? null : Number(value.sourceId),
      calculationTypeId: !this.isCalculationTypeVisible
        ? this.calculationTypeIdForSource()
        : this.toCalculationTypeId(value.calculationTypeId),
      sumFieldId: isRows && this.isSumCalculationType(value.calculationTypeId)
        ? value.sumFieldId
        : null,
      groupFieldId: !isRows || value.groupFieldId === NO_GROUPING ? null : value.groupFieldId,

      calculationDayId: isRange
        ? null
        : value.calculationDayId === null || value.calculationDayId === DATE_RANGE_IDENTIFIER
          ? null
          : Number(value.calculationDayId),
      dateFieldId: this.periodDateFieldId,
      dateFromFieldId: isRange ? value.dateFromFieldId : null,
      dateToFieldId: isRange ? value.dateToFieldId : null,
      dateFromValue: isRange ? toIsoDate(this.rangeFrom) : null,
      dateToValue: isRange ? toIsoDate(this.rangeTo) : null,
      iconCode: value.iconCode,
      detailFieldIds: isRows ? [...value.detailFieldIds] : [],
      displayInDashboard: value.displayInDashboard,
      filters: this.filterRoot
    };
  }
}

type DataSourceFieldOption = DataSource['fields'][number];

function atMidnight(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function parseIsoDate(value: string | null | undefined): Date | null {
  if (value === null || value === undefined) {
    return null;
  }

  const parts = value.trim().split('-');
  if (parts.length !== 3) {
    return null;
  }

  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }

  return new Date(year, month - 1, day);
}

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

function newFilterCondition(): FilterCondition {
  return { kind: 'condition', id: newFilterId(), fieldId: null, operator: '', value: null, values: [] };
}

function newFilterGroup(): FilterGroup {
  return { kind: 'group', id: newFilterId(), logic: 'AND', children: [newFilterCondition()] };
}

function newFilterId(): number {
  return Math.floor(Math.random() * 1_000_000_000);
}

function cloneFilterNode(node: FilterNode | null): FilterNode | null {
  if (node === null) {
    return null;
  }
  if (node.kind === 'condition') {
    return { ...node, values: [...node.values] };
  }
  return { ...node, children: node.children.map(child => cloneFilterNode(child) as FilterNode) };
}

function filterInputTypeOf(field: DataSourceField | null): string | null {
  if (field === null) {
    return null;
  }
  const declared = (field.filterInputType ?? '').trim().toUpperCase();
  if (declared === FILTER_INPUT_LIST) {
    return FILTER_INPUT_LIST;
  }
  if (isDateType(field.dataType)) {
    return FILTER_INPUT_DATE;
  }
  return isNumberType(field.dataType) ? FILTER_INPUT_NUMBER : FILTER_INPUT_TEXT;
}

function isNumberType(dataType: string | null | undefined): boolean {
  const normalized = (dataType ?? '').trim().toLowerCase();
  return [
    'int', 'bigint', 'smallint', 'tinyint', 'decimal', 'numeric',
    'money', 'smallmoney', 'float', 'real'
  ].includes(normalized);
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

function pruneEmptyFilterGroups(group: FilterGroup): FilterGroup | null {
  group.children = group.children
    .map(child => (child.kind === 'group' ? pruneEmptyFilterGroups(child) : child))
    .filter((child): child is FilterNode => child !== null);

  return group.children.length === 0 ? null : group;
}

function normalizeFilterRoot(root: FilterGroup | null): FilterGroup | null {
  if (root === null) {
    return null;
  }
  return root.children.length === 0
    ? { kind: 'group', id: root.id, logic: root.logic, children: [newFilterCondition()] }
    : root;
}

function collectFilterConditions(node: FilterNode | null): FilterCondition[] {
  if (node === null) {
    return [];
  }
  if (node.kind === 'condition') {
    return [node];
  }
  return node.children.flatMap(collectFilterConditions);
}

function mergeFilterValueOptions(
  base: FilterValueOption[], incoming: FilterValueOption[]): FilterValueOption[] {
  const seen = new Set(base.map(option => option.value));
  return [...base, ...incoming.filter(option => !seen.has(option.value))];
}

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

function toIsoDate(date: Date | null): string | null {
  if (date === null) {
    return null;
  }

  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}