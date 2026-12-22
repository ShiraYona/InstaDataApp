import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SourceApproval } from '../models/data-definition.model';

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
}
