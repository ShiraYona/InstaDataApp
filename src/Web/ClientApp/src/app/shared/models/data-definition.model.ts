

export type CalculationTypeId = number;

export interface LookupOption {
  value: string;
  label: string;
  icon?: string;
  isSum?: boolean;
  code?: string | null;
  requiresSumField?: boolean;
}

export interface CalculationTypeChoice extends Omit<LookupOption, 'value'> {
  value: CalculationTypeId;
}

export interface CardIconOption {
  id: number;
  label: string;
}

export interface DataSourceField {
  fieldId: number;
  label: string;
  fieldName: string;
  dataType: string;
  isSummable: boolean;
  isGroupable: boolean;
  isVisible?: boolean | null;
  isFilterable: boolean;
  filterInputType?: string | null;
  valueSource?: string | null;
  isNullable?: boolean | null;
}

export interface FilterOperator {
  code: string;
  label: string;
  needsValue: boolean;
  isMultiValue: boolean;
}

export interface DataSource {
  sourceId: number;
  label: string;
  sourceType: string;
  outputType: string;
  dateFieldId: number | null;
  hasDateParameters?: boolean;
  fields: DataSourceField[];
}


export type FilterLogic = 'AND' | 'OR';

export interface FilterCondition {
  kind: 'condition';
  id: number;
  fieldId: number | null;
  operator: string;
  /** ערך יחיד (טקסט / מספר / תאריך) */
  value: string | null;
  /** ערכים מרובים (כשהקלט הוא רשימה) */
  values: string[];
}

/** קבוצת תנאים — AND / OR בין הילדים, עד maxFilterDepth רמות */
export interface FilterGroup {
  kind: 'group';
  id: number;
  logic: FilterLogic;
  children: FilterNode[];
}

export type FilterNode = FilterGroup | FilterCondition;

/** הגדרות הנתון שנשלחות לשרת */
export interface MetricDraft {
  name: string;
  sourceId: number | null;
  /** מזהה סוג החישוב מ-CTRL_CalculationTypes */
  calculationTypeId: CalculationTypeId | null;
  /** רלוונטי רק ל-SUM */
  sumFieldId: number | null;
  groupFieldId: number | null;
  /**
   * תקופת החישוב: מזהה שורה ב-CTRL_CalculationDays (נשמר ב-DataRangingType).
   * שורה שערכה 0 = "טווח תאריכים מהטבלה".
   * `null` = נבחר טווח תאריכים מפורש בשני השדות שלמטה.
   */
  calculationDayId: number | null;
  /** מפתח זר ל-CTRL_CalculationDays.Id — נקרא מן השרת ברשומת הנתונים */
  dataRangingType?: number | null;
  /**
   * עמודת התאריך של הנתון (CTRL_Metrics.DateFieldID) — עליה נקבעת התקופה,
   * בין "N ימים" ובין טווח "מהמוקדם למאוחר". `null` = ברירת המחדל של המקור.
   */
  dateFieldId?: number | null;
  /** שדה התאריך שממנו מתחיל הטווח — רלוונטי רק כשקיים טווח מפורש */
  dateFromFieldId: number | null;
  /** שדה התאריך שבו נגמר הטווח — יחד עם dateFromFieldId */
  dateToFieldId: number | null;
  /** תחילת הטווח בפועל (yyyy-MM-dd) — נשלח לשרת לתצוגה המקדימה ולתצוגת העריכה */
  dateFromValue?: string | null;
  /** סוף הטווח בפועל (yyyy-MM-dd) */
  dateToValue?: string | null;
  /** IconCode מתוך סמלי הכרטיס */
  iconCode: string | null;
  /** שדות הפירוט לפי FieldID, בסדר התצוגה */
  detailFieldIds: number[];
  /** האם להציג את הנתון במערכת הניהול והבקרה (נשמר ב-IsActive) */
  displayInDashboard: boolean;
  /**
   * תנאי הסינון — צומת שורש יחיד (קבוצה) או `null` כשאין תנאי סינון.
   * השרת מאמת ומנרמל, ולכן תנאי שלא מולא נשלח כפי שהוא ומושלך שם.
   */
  filters: FilterNode | null;
}

/** ערך בבורר של שדה סינון מסוג LIST */
export interface FilterValueOption {
  value: string;
  label: string;
}

export interface PreviewResult {
  rows: Array<{ key: string; label: string; value: number | null }>;
  total: number;
}

export interface SourceDateBounds {
  minDate: string | null;
  maxDate: string | null;
}

export interface SourceApproval {
  sourceName: string;
  sourceType: string;
  schemaName: string;
  isApproved: boolean;
  approvedDate: string | null;
  approvedBy: string | null;
}


/** שדה בהגדרת מקור מידע — כולל שדות שאינם בשימוש */
export interface DataSourceFieldDetail {
  fieldId: number;
  fieldName: string;
  displayName: string;
  dataType: string;
  isActive: boolean;
  isVisible: boolean;
  isFilterable: boolean;
  isGroupable: boolean;
  isSummable: boolean;
  isNullable: boolean | null;
  filterInputType: string | null;
  valueSource: string | null;
  displayOrder: number;
}

export interface DataSourceParameter {
  parameterName: string;
  parameterType: string;
  isRequired: boolean;
  parameterValue: string | null;
  displayOrder: number;
}

/** הגדרה מלאה של מקור מידע — לצפייה ולעריכה */
export interface DataSourceDetails {
  sourceId: number;
  sourceName: string;
  sourceType: string;
  schemaName: string;
  objectName: string;
  outputType: string;
  isActive: boolean;
  createdDate: string;
  updatedDate: string | null;
  approvedBy: string | null;
  approvedDate: string | null;
  fields: DataSourceFieldDetail[];
  parameters: DataSourceParameter[];
}

export interface ManagedDataSource {
  key: string;
  sourceId: number | null;
  sourceName: string;
  sourceType: string;
  outputType: string | null;
  activeFieldCount: number;
  fieldCount: number;
  approvedBy: string | null;
  approvedDate: string | null;
  updatedDate: string | null;
}
