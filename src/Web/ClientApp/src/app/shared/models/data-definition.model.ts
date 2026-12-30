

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
  inputTypes?: string[];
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
  value: string | null;
  values: string[];
}

export interface FilterGroup {
  kind: 'group';
  id: number;
  logic: FilterLogic;
  children: FilterNode[];
}

export type FilterNode = FilterGroup | FilterCondition;

export interface MetricDraft {
  name: string;
  sourceId: number | null;
  calculationTypeId: CalculationTypeId | null;
  sumFieldId: number | null;
  groupFieldId: number | null;
  calculationDayId: number | null;
  dataRangingType?: number | null;
  dateFieldId?: number | null;
  dateFromFieldId: number | null;
  dateToFieldId: number | null;
  dateFromValue?: string | null;
  dateToValue?: string | null;
  iconCode: string | null;
  detailFieldIds: number[];
  displayInDashboard: boolean;
  filters: FilterNode | null;
}

export interface FilterValueOption {
  value: string;
  label: string;
}

export interface PreviewResult {
  rows: Array<{ key: string; label: string; value: number | null }>;
  total: number;
  isError: boolean;
  message: string | null;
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


export interface ManagedDataSource {
  key: string;
  sourceId: number;
  sourceName: string;
  sourceType: string;
  outputType: string | null;
  activeFieldCount: number;
  fieldCount: number;
  approvedBy: string | null;
  approvedDate: string | null;
  updatedDate: string | null;
  isActive: boolean;
}
