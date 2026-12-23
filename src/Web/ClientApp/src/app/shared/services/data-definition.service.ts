import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, defer, map, shareReplay, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  DataSource,
  FilterNode,
  FilterOperator,
  FilterValueOption,
  LookupOption,
  ManagedDataSource,
  MetricDraft,
  PreviewResult,
  SourceDateBounds
} from '../models/data-definition.model';
import { DataCatalogClient, MetricListItemDto, SetMetricActiveRequest } from '../../web-api-client';

@Injectable({ providedIn: 'root' })
export class DataDefinitionService {
  private readonly http = inject(HttpClient);
  private readonly dataCatalogClient = inject(DataCatalogClient);

  private readonly baseUrl = `${environment.baseUrl}/api/data-definitions`;


  private readonly lookupFactories = {
    sources$: () => this.http.get<LookupOption[]>(`${this.baseUrl}/sources`),
    calculationPeriods$: () => this.http.get<LookupOption[]>(`${this.baseUrl}/calculation-periods`),
    dateRangeTypes$: () => this.http.get<LookupOption[]>(`${this.baseUrl}/date-range-types`),
    cardIconList$: () => this.http.get<LookupOption[]>(`${this.baseUrl}/card-icons`),
    calculationTypeList$: () => this.http.get<LookupOption[]>(`${this.baseUrl}/calculation-types`),
    filterOperatorList$: () => this.http.get<FilterOperator[]>(`${this.baseUrl}/filter-operators`)
  };

  private sources$ = this.shareOnce(this.lookupFactories['sources$']);
  private calculationPeriods$ = this.shareOnce(this.lookupFactories['calculationPeriods$']);
  private dateRangeTypes$ = this.shareOnce(this.lookupFactories['dateRangeTypes$']);
  private cardIconList$ = this.shareOnce(this.lookupFactories['cardIconList$']);
  private calculationTypeList$ = this.shareOnce(this.lookupFactories['calculationTypeList$']);
  private filterOperatorList$ = this.shareOnce(this.lookupFactories['filterOperatorList$']);


  getSources(forceReload = false): Observable<LookupOption[]> {
    if (forceReload) {
      this.sources$ = this.shareOnce(this.lookupFactories['sources$']);
    }
    return this.sources$;
  }

  getSourceFields(sourceId: number): Observable<DataSource> {
    return this.http.get<DataSource>(`${this.baseUrl}/sources/${sourceId}`);
  }

  /** כל השורות מ-CTRL_DataSources — לטבלת ניהול מקורות נתונים */
  getManagedSources(): Observable<ManagedDataSource[]> {
    return this.http.get<ManagedDataSource[]>(`${this.baseUrl}/managed-sources`).pipe(
      map(rows => rows.map(row => ({ ...row, key: String(row.sourceId) })))
    );
  }

  /** תקופות החישוב לטופס הנתון — כולל "טווח תאריכים" */
  getCalculationPeriods(forceReload = false): Observable<LookupOption[]> {
    if (forceReload) {
      this.calculationPeriods$ = this.shareOnce(this.lookupFactories['calculationPeriods$']);
    }
    return this.calculationPeriods$;
  }

  /**
   * "תקופת נתונים" של לוח הבקרה — ישירות מטבלת תקופות החישוב, מסודר לפי מספר הימים.
   * אין "טווח תאריכים": הוא אינו תקופה ואין לו משמעות בסינון לוח הבקרה.
   */
  getDateRangeTypes(forceReload = false): Observable<LookupOption[]> {
    if (forceReload) {
      this.dateRangeTypes$ = this.shareOnce(this.lookupFactories['dateRangeTypes$']);
    }
    return this.dateRangeTypes$;
  }

  getCardIcons(forceReload = false): Observable<LookupOption[]> {
    if (forceReload) {
      this.cardIconList$ = this.shareOnce(this.lookupFactories['cardIconList$']);
    }
    return this.cardIconList$;
  }

  getCalculationTypes(): Observable<LookupOption[]> {
    return this.calculationTypeList$;
  }

  getFilterOperators(): Observable<FilterOperator[]> {
    return this.filterOperatorList$;
  }

  getFilterValueOptions(fieldId: number): Observable<FilterValueOption[]> {
    return this.http.get<FilterValueOption[]>(
      `${this.baseUrl}/filter-value-options/${fieldId}`);
  }


  getCurrentDate(): Observable<Date> {
    return this.http
      .get<unknown>(`${this.baseUrl}/current-date`)
      .pipe(map(date => this.parseLocalDate(date)));
  }

  getSourceDateBounds(sourceId: number, fieldId: number): Observable<SourceDateBounds> {
    return this.http.get<SourceDateBounds>(
      `${this.baseUrl}/source-date-bounds/${sourceId}`,
      { params: { fieldId } });
  }


  preview(draft: MetricDraft): Observable<PreviewResult> {
    return this.http.post<PreviewResult>(`${this.baseUrl}/preview`, this.toWire(draft));
  }

  save(draft: MetricDraft): Observable<number> {
    return this.http.post<number>(`${this.baseUrl}`, this.toWire(draft));
  }

  
  private shareOnce<T>(factory: () => Observable<T>): Observable<T> {
    return defer(factory).pipe(
      catchError(error => {
        this.invalidateIfFailed();
        return throwError(() => error);
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );
  }

  private invalidateIfFailed(): void {
    const clearable = this as unknown as Record<string, Observable<unknown>>;
    for (const field of Object.keys(this.lookupFactories)) {
      if (!(clearable[field] instanceof Observable)) {
        continue;
      }
      const factory = this.lookupFactories[field as keyof typeof this.lookupFactories];
      clearable[field] = this.shareOnce(factory as () => Observable<unknown>);
    }
  }

  
  private parseLocalDate(date: unknown): Date {
    if (Array.isArray(date) && date.length >= 3) {
      // פורמט מערך: [שנה, חודש (1-12), יום]
      return new Date(date[0], date[1] - 1, date[2]);
    }

    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date));
    if (match === null) {
      return new Date(String(date));
    }
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }

  private toWire(draft: MetricDraft) {
    return {
      name: draft.name,
      sourceId: draft.sourceId,
      calculationTypeId: draft.calculationTypeId,
      sumFieldId: draft.sumFieldId,
      groupFieldId: draft.groupFieldId,
      calculationDayId: draft.calculationDayId,
      dateFieldId: draft.dateFieldId,
      dateFromFieldId: draft.dateFromFieldId,
      dateToFieldId: draft.dateToFieldId,
      dateFromValue: draft.dateFromValue,
      dateToValue: draft.dateToValue,
      iconCode: draft.iconCode,
      detailFieldIds: draft.detailFieldIds,
      displayInDashboard: draft.displayInDashboard,
      filters: this.toFilterWire(draft.filters)
    } satisfies Record<string, unknown>;
  }

  private toFilterWire(node: FilterNode | null): FilterNodeWire | null {
    if (node === null) {
      return null;
    }

    if (node.kind === 'condition') {
      return {
        kind: 'condition',
        fieldId: node.fieldId,
        operatorCode: node.operator,
        value: node.value,
        values: node.values
      };
    }

    return {
      kind: 'group',
      logic: node.logic,
      children: node.children.map(child => this.toFilterWire(child))
    };
  }


  //הוספות של הני
  
    /** קטלוג הנתונים — כל הנתונים מטבלת CTRL_Metrics */
  getAllMetrics(): Observable<MetricListItemDto[]> {
    return this.dataCatalogClient.get();
  }
    /** שינוי מצב פעיל / מושבת — נשמר ב-DB */
  setMetricActive(metricId: number, isActive: boolean): Observable<void> {
    return this.dataCatalogClient
      .setActive(metricId, new SetMetricActiveRequest({ isActive }))
      .pipe(map(() => undefined));
  }

      /** מחיקת נתון — נמחקת מ-DB */
  deleteMetric(metricId: number): Observable<void> {
    return this.dataCatalogClient
      .delete(metricId)
      .pipe(map(() => undefined));
  }

  updateMetric(metricId: number, draft: MetricDraft, rowVersion: string | null): Observable<void> {
    const headers = rowVersion ? new HttpHeaders({ 'If-Match': `"${rowVersion}"` }) : undefined;

    return this.http
      .put<void>(`${this.dataCatalogClientBaseUrl}/${metricId}`, this.toWire(draft), { headers })
      .pipe(map(() => undefined));
  }

  private readonly dataCatalogClientBaseUrl = `${environment.baseUrl}/api/DataCatalog`;


}

/** צומת סינון כפי שהוא נשלח לשרת (MetricFilterNodeDto) */
type FilterNodeWire = {
  kind: string;
  logic?: string;
  children?: Array<FilterNodeWire | null>;
  fieldId?: number | null;
  operatorCode?: string;
  value?: string | null;
  values?: string[];
};
