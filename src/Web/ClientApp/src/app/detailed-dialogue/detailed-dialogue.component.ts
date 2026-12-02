import { Component, inject, signal, computed, input, Input, output, OnInit, OnChanges, SimpleChanges } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { MetricDetail, SystemGroup } from '../shared/models/controlPanel/MetricDetail';
import { ControlPanel } from '../shared/services/control-panel';
import { of, Subject } from 'rxjs';
import { catchError, switchMap, timeout } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MetricCard } from '../shared/models/controlPanel/MetricCard';
import { CreateTaskComponent } from '../create-task/create-task.component';

@Component({
  selector: 'app-detailed-dialogue',
  standalone: true,
  imports: [DecimalPipe, CreateTaskComponent],
  templateUrl: './detailed-dialogue.component.html',
  styleUrl: './detailed-dialogue.component.scss'
})
export class DetailedDialogueComponent implements OnInit, OnChanges {
  private readonly api = inject(ControlPanel);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  private readonly _metricKey = signal('');
  readonly metricKeyValue = this._metricKey.asReadonly();

  @Input({ required: true })
  set metricKey(v: string) {
    this._metricKey.set(v);
  }
@Input() card: MetricCard | null = null;

@Input() fromDate: string | null = null;
@Input() toDate: string | null = null;

  private readonly loadRequest$ = new Subject<{ key: string; groupValue: string | null }>();

  constructor() {
    this.loadRequest$
      .pipe(
        switchMap(({ key, groupValue }) =>
          this.api.getDetails(key, null, groupValue, this.search(), this.fromDate, this.toDate).pipe(
            timeout(60000),
            catchError(() => {
              this.failed.set(true);
              this.endLoading();
              return of(null);
            })
          )
        ),
        takeUntilDestroyed()
      )
      .subscribe(d => {
        if (d === null) return;
        this.detail.set(d);
        this.hasLoadedOnce.set(true);   // תשובה התקבלה — מעכשיו מותר להחליט "אין נתונים"
        this.endLoading();
      });
  }

  ngOnInit(): void {
    const key = this._metricKey();
    if (key) this.load(key);
    this.lastLoadedRange = `${this.fromDate}|${this.toDate}`;
  }

  ngOnChanges(changes: SimpleChanges): void {
    const key = this._metricKey();
    if (!key) return;
    const from = changes['fromDate'];
    const to = changes['toDate'];
    if (from?.firstChange || to?.firstChange) return;
    if (!from && !to) return;
    const range = `${this.fromDate}|${this.toDate}`;
    if (range === this.lastLoadedRange) return;
    this.lastLoadedRange = range;
    this.load(key);
  }

  /** האם כבר נשלחה הבקשה הראשונה — מונע בקשה כפולה מ-ngOnChanges כפול */
  private hasLoadedOnce = signal(false);

  readonly closed = output<void>();

  readonly detail = signal<MetricDetail | null>(null);
  readonly loading = signal(false);
  readonly recordsLoading = signal(false);
  readonly failed = signal(false);
  readonly search = signal('');
  readonly selectedGroup = signal<string | null>(null);
  readonly showCreateTask = signal(false);
  /** סעיף 7.2.3 — המזהה המספרי של הנתון, מועבר למשימה כ-MetricID. */
  readonly metricId = input<number | null>(null);
  /** סעיף 7.2.2.2 / 7.2.4.4 — פרטי המקור שמועברים לטופס יצירת המשימה מלוח הבקרה. */
  readonly createTaskSource = computed(() => ({
    origin: 'dashboard' as const,
    sourceSystemCode: this.detail()?.sourceId != null ? String(this.detail()!.sourceId) : null,
    sourceEntityType: 'metric',
    sourceEntityId: this._metricKey() || null,
    sourceURL: this._metricKey()
      ? `/detailed-dialogue/${encodeURIComponent(this._metricKey())}`
      : null,
    metricId: this.metricId(),
  }));
  readonly exporting = signal(false);
  readonly exportError = signal<string | null>(null);
  private searchTimer?: ReturnType<typeof setTimeout>;
  readonly sortKey = signal<string | null>(null);
  readonly sortDirection = signal<'asc' | 'desc'>('asc');
  readonly pageIndex = signal(0);
  readonly pageSize = 25;
  private lastLoadedRange: string | null = null;
  private load(key: string, groupValue: string | null = null, resetGroup = true, rowsOnly = false): void {
    if (rowsOnly) {
      this.recordsLoading.set(true);
    } else {
      this.loading.set(true);
      this.failed.set(false);
    }
    if (resetGroup) this.selectedGroup.set(groupValue);
    this.pageIndex.set(0);
    this.loadRequest$.next({ key, groupValue });
  }

  private endLoading(): void {
    this.loading.set(false);
    this.recordsLoading.set(false);
  }

  readonly systems = computed<SystemGroup[]>(() => {
    const fromDetail = this.detail()?.systems;
    if (fromDetail?.length) return fromDetail;
    // גיבוי מהכרטיס הראשי כשהפירוט לא נטען
    return (this.card?.groups ?? []).map(g => ({
      sourceId: 0,
      sourceName: g.value || '—',
      groupValue: g.value,
      records: g.records,
      totalValue: g.totalValue ?? null
    }));
  });
 readonly groupName = computed(() => {
  const d = this.detail();
  const names = [d?.groupFieldName, d?.valueFieldName]
    .filter((n): n is string => !!n && n.trim() !== '');
  return new Set(names.map(n => n.toLowerCase()));
});

 readonly hasGrouping = computed(() => this.groupName().size > 0);
  readonly columns = computed(() =>
    (this.detail()?.columns ?? []).map(c => ({ key: c.fieldName, label: c.label, dataType: c.dataType }))
  );
  readonly totalRecords = computed(() => this.detail()?.totalRecords ?? 0);
  readonly totalValue = computed(() => this.detail()?.totalValue ?? null);
  readonly isCount = computed(() => {
    const d = this.detail();
    const calc = (d?.calcType ?? d?.signType ?? '').trim().toUpperCase();
    return calc === 'COUNT';
  });
    /** אין נתונים להצגה — רק אחרי שהתקבלה תשובה מהשרת */
  readonly noData = computed(() => {
    const d = this.detail();
    if (this.loading()) return false;
    if (!this.hasLoadedOnce()) return false;      // ← לא לפני שהתשובה התקבלה
    if (!d) return false;                          // ← חדש: אין תשובה = אין "ריק"
    if ((d.records?.length ?? 0) > 0) return false;
    if ((d.totalRecords ?? 0) > 0) return false;
    const hasGroups = this.systems().some(g => (g.records ?? 0) > 0);
    if (hasGroups) return false;
    return true;
  });

readonly summary = computed(() => {
  const d = this.detail();
  const c = this.card;
  return [
    { key: 'value',   label: 'ערך הנתון',   value: d?.dataValue   || c?.value   || '—' },
    { key: 'records', label: 'רשומות',       value: String(d?.totalRecords ?? 0) },
    { key: 'source',  label: 'מקור נתונים', value: d?.sourceName  || c?.source     || '—' },
  ];
});

  readonly filteredRecords = computed(() => {
    const q = this.search().trim().toLowerCase();
    const rows = this.detail()?.records ?? [];
    if (!q) return rows;
    const keys = this.columns().map(c => c.key);
    return rows.filter(r => keys.some(k => String(r[k] ?? '').toLowerCase().includes(q)));
  });

  readonly sortedRecords = computed(() => {
    const key = this.sortKey();
    const dir = this.sortDirection() === 'asc' ? 1 : -1;
    if (!key) return this.filteredRecords();
    const type = this.columns().find(c => c.key === key)?.dataType ?? 'string';
    return [...this.filteredRecords()].sort((a, b) => {
      const va = a[key], vb = b[key];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (type === 'number' || type === 'decimal' || type === 'int') return (Number(va) - Number(vb)) * dir;
      if (type === 'date' || type === 'datetime') return (new Date(va as string).getTime() - new Date(vb as string).getTime()) * dir;
      return String(va).localeCompare(String(vb), 'he') * dir;
    });
  });

  readonly totalItems = computed(() => this.sortedRecords().length);
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.totalItems() / this.pageSize)));
  readonly pageRows = computed(() => {
    const start = this.pageIndex() * this.pageSize;
    return this.sortedRecords().slice(start, start + this.pageSize);
  });

  showRecords(row: SystemGroup): void {
    this.selectedGroup.set(row.groupValue ?? null);
    this.load(this._metricKey(), row.groupValue ?? null, false, true);
  }

  clearGroup(): void {
    this.selectedGroup.set(null);
    this.load(this._metricKey(), null, false, true);
  }

  onSearch(v: string): void {
    this.search.set(v);
    this.pageIndex.set(0);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(this._metricKey(), this.selectedGroup(), false, true), 350);
  }

  sortBy(key: string): void {
    if (this.sortKey() === key) {
      this.sortDirection.set(this.sortDirection() === 'asc' ? 'desc' : 'asc');
    } else {
      this.sortKey.set(key);
      this.sortDirection.set('asc');
    }
    this.pageIndex.set(0);
  }

  goToPage(i: number): void {
    if (i < 0 || i >= this.totalPages()) return;
    this.pageIndex.set(i);
  }

 formatCurrency(v: number | null | undefined, decimals = 2): string {
  if (v == null) return '—';
  const hasFraction = !Number.isInteger(v);
  return '₪' + new Intl.NumberFormat('he-IL', hasFraction
    ? { minimumFractionDigits: Math.min(1, decimals), maximumFractionDigits: decimals }
    : { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(v);
}

  cell(record: Record<string, unknown>, key: string, type = ''): string {
    const v = record[key];
    if (v == null) return '—';
    if ((type === 'date' || type === 'datetime') && !isNaN(Date.parse(String(v))))
      return new Date(String(v)).toLocaleDateString('he-IL');
    if (type === 'number' || type === 'decimal' || type === 'int')
      return new Intl.NumberFormat('he-IL',
        { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(v));
    return String(v);
  }

  close(): void { this.closed.emit(); }

  // ---- יצירת משימה ----
  openCreateTask(): void {
    this.showCreateTask.set(true);
  }

  onTaskCreated(): void {
    this.showCreateTask.set(false);
  }

  retry(): void {
    if (!this._metricKey()) return;
    const rowsOnly = this.detail() !== null;
    this.load(this._metricKey(), this.selectedGroup(), false, rowsOnly);
  }

  exportCsv(): void {
    if (this.exporting() || this.loading()) return;
    this.exporting.set(true);
    this.exportError.set(null);

    this.api.exportDetailsCsv(this._metricKey(), this.selectedGroup(), this.search(), this.fromDate, this.toDate)
      .pipe(timeout(120000))
      .subscribe({
        next: res => {
          this.exporting.set(false);
          const body = res.body;
          if (!body || body.size === 0) {
            this.exportError.set('לא התקבלו נתונים לייצוא');
            return;
          }
          const name = this.fileNameFrom(res.headers.get('Content-Disposition'))
            ?? `metric-${this._metricKey()}.csv`;
          this.saveBlob(body, name);
        },
        error: () => {
          this.exporting.set(false);
          this.exportError.set('ייצוא הקובץ נכשל. נסה שוב מאוחר יותר.');
        }
      });
  }

  private fileNameFrom(disposition: string | null): string | null {
    if (!disposition) return null;
    const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
    if (utf8) return decodeURIComponent(utf8[1]);
    const plain = /filename="?([^";]+)"?/i.exec(disposition);
    return plain ? plain[1] : null;
  }

  private saveBlob(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
