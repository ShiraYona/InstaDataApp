import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { DataSourceDetails, SourceApproval } from '../models/data-definition.model';

/** מקור מאושר — כפי שחוזר מ-approved-sources */
export interface ApprovedSource {
  sourceName: string;
  sourceType: string;
  schemaName: string;
  isConfigured: boolean;
  configuredCount: number;
  sourceId: number | null;
}

@Injectable({ providedIn: 'root' })
export class SourceCatalogService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.baseUrl}/api/DataCatalog`;

  getSources(sourceType?: 'TABLE' | 'PROCEDURE'): Observable<SourceApproval[]> {
    let params = new HttpParams();
    if (sourceType) {
      params = params.set('sourceType', sourceType);
    }
    return this.http.get<SourceApproval[]>(`${this.baseUrl}/sources`, { params });
  }

  setApproval(sourceName: string, sourceType: 'TABLE' | 'PROCEDURE', isApproved: boolean): Observable<void> {
    return this.http
      .put<void>(`${this.baseUrl}/sources/approval`, { sourceName, sourceType, isApproved })
      .pipe(map(() => undefined));
  }

  /** המקורות המאושרים — כולל המזהה של אלה שכבר הוגדרו */
  getApprovedSources(): Observable<ApprovedSource[]> {
    return this.http.get<ApprovedSource[]>(`${this.baseUrl}/approved-sources`);
  }

  /** ההגדרה המלאה של מקור מידע — לצפייה ולעריכה */
  getSourceDetails(sourceId: number): Observable<DataSourceDetails> {
    return this.http.get<DataSourceDetails>(`${this.baseUrl}/data-sources/${sourceId}`);
  }
}
