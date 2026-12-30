import { Component, DestroyRef, QueryList, ViewChild, ViewChildren, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { EMPTY, Subject, Subscription, catchError, finalize, map, merge, timer } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectButtonModule } from 'primeng/selectbutton';
import { SortIcon, Table, TableModule } from 'primeng/table';
import { SortMeta } from 'primeng/api';
import { TooltipModule } from 'primeng/tooltip';
import { SourceApproval } from '../shared/models/data-definition.model';
import { DisplayLayoutService } from '../shared/services/display-layout.service';
import { SourceCatalogService } from '../shared/services/source-catalog.service';
import { AddDataSourcesComponent } from '../add-data-sources/add-data-sources.component';
import { ViewingDataSourcesComponent } from '../viewing-data-sources/viewing-data-sources.component';

interface TypeFilterOption {
  label: string;
  value: 'ALL' | 'TABLE' | 'PROCEDURE';
}

@Component({
  selector: 'app-catalog-of-sources',
  standalone: true,
  imports: [
    DatePipe,
    FormsModule,
    ButtonModule,
    InputTextModule,
    MessageModule,
    SelectButtonModule,
    TableModule,
    TooltipModule,
    AddDataSourcesComponent,
    ViewingDataSourcesComponent
  ],
  templateUrl: './catalog-of-sources.component.html',
  styleUrl: './catalog-of-sources.component.scss'
})
export class CatalogOfSourcesComponent {
  private readonly sourceCatalog = inject(SourceCatalogService);
  private readonly displayLayout = inject(DisplayLayoutService);
  private readonly destroyRef = inject(DestroyRef);

  readonly sources = signal<SourceApproval[]>([]);
  readonly loading = signal(false);
  readonly refreshing = signal(false);
  readonly error = signal<string | null>(null);

  readonly pendingNames = signal<ReadonlySet<string>>(new Set());

  readonly typeFilter = signal<'ALL' | 'TABLE' | 'PROCEDURE'>('ALL');

  readonly typeFilterOptions: TypeFilterOption[] = [
    { label: 'הכול', value: 'ALL' },
    { label: 'טבלאות', value: 'TABLE' },
    { label: 'פרוצדורות', value: 'PROCEDURE' }
  ];

  readonly searchTerm = signal('');

  readonly filteredSources = computed(() => {
    const byType = this.typeFilter();
    const term = this.searchTerm().trim().toLocaleLowerCase();
    const rows = byType === 'ALL'
      ? this.sources()
      : this.sources().filter(s => String(s.sourceType).toUpperCase() === byType);

    if (!term) {
      return rows;
    }
    return rows.filter(s => this.rowSearchText(s).includes(term));
  });

  /** טקסט החיפוש של שורה — כל השדות המוצגים בטבלה, כולל תוויות הסוג והתאריך בפורמט התצוגה */
  private rowSearchText(source: SourceApproval): string {
    const typeLabel = this.sourceTypeLabel(source.sourceType);
    const dateLabel = source.approvedDate
      ? new DatePipe('he-IL').transform(source.approvedDate, 'dd/MM/yyyy') ?? ''
      : '';

    return [
      source.sourceName,
      source.schemaName,
      source.sourceType,
      typeLabel,
      source.isApproved ? 'מאושר' : 'לא מאושר',
      source.approvedBy,
      source.approvedDate,
      dateLabel
    ]
      .filter((value): value is string => !!value)
      .join(' ')
      .toLocaleLowerCase();
  }

  /** תווית הסוג כפי שמוצגת בטבלה — משמשת גם לחיפוש */
  sourceTypeLabel(sourceType: string): string {
    return String(sourceType).toUpperCase() === 'PROCEDURE' ? 'פרוצדורה' : 'טבלה';
  }

  readonly approvedCount = computed(() => this.sources().filter(s => s.isApproved).length);

  readonly hasNoRows = computed(
    () => this.filteredSources().length === 0 && !this.loading() && !this.refreshing() && !this.error()
  );

  private readonly loadTrigger = new Subject<boolean>();
  private inFlight: Subscription | null = null;

  constructor() {
    this.loadTrigger.pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(refresh => this.startLoad(refresh));

    this.load();
    this.loadConfiguredIds();
  }

  private startLoad(refresh: boolean): void {
    if (this.inFlight) {
      return; 
    }

    const spinner$ = refresh ? timer(250) : EMPTY;

    this.loading.set(!refresh);
    this.refreshing.set(false);
    this.error.set(null);

    this.inFlight = merge(
      spinner$.pipe(map(() => (refresh ? this.refreshing : this.loading).set(true))),
      this.sourceCatalog.getSources()
    ).pipe(
      catchError(() => {
        this.error.set('טעינת הקטלוג נכשלה.');
        return EMPTY;
      }),
      finalize(() => {
        this.inFlight = null;
        this.loading.set(false);
        this.refreshing.set(false);
      })
    ).subscribe(result => {
      if (Array.isArray(result)) {
        this.sources.set(result as SourceApproval[]);
      }
    });
  }

  load(): void {
    this.loadTrigger.next(this.sources().length > 0);
    this.loadConfiguredIds();
  }

  setTypeFilter(type: 'ALL' | 'TABLE' | 'PROCEDURE'): void {
    this.typeFilter.set(type);
  }

  onSearch(event: Event): void {
    this.searchTerm.set((event.target as HTMLInputElement).value);
  }

  private readonly sortClicks = new Map<string, number>();
  @ViewChildren(SortIcon) private sortIcons!: QueryList<SortIcon>;
  @ViewChild('table') private table!: Table;
  /** הסדר המקורי מהשרת — PrimeNG ממיין את המערך במקום, ולכן שומרים עותק */
  private originalOrder: SourceApproval[] = [];
  private isSorted = false;

  onSortChange(event: SortMeta): void {
    if (event.order === 0) {
      return;
    }

    const clicks = (this.sortClicks.get(event.field) ?? 0) + 1;
    this.sortClicks.set(event.field, clicks);

    if (clicks % 3 === 0) {
      // לחיצה שלישית: מבטלים את המיון בטבלה, ואז מחזירים את הסדר המקורי
      this.isSorted = false;
      this.table.sortField = null;
      this.table.sortOrder = 0;
      this.table.value = [...this.originalOrder];
      this.sortIcons.forEach(icon => icon.updateSortState());
      return;
    }

    if (!this.isSorted) {
      this.originalOrder = [...this.sources()];
      this.isSorted = true;
    }
  }

  isPending(sourceName: string): boolean {
    return this.pendingNames().has(sourceName);
  }

  toggleApproval(source: SourceApproval): void {
    if (this.isPending(source.sourceName)) {
      return;
    }

    const next = !source.isApproved;

    this.pendingNames.update(names => new Set(names).add(source.sourceName));
    this.error.set(null);

    this.sourceCatalog.setApproval(source.sourceName, source.sourceType as 'TABLE' | 'PROCEDURE', next).subscribe({
      next: () => {
        this.patchRow(source,
          next
            ? {
                isApproved: true,
                approvedDate: source.isApproved ? source.approvedDate : new Date().toISOString(),
                approvedBy: source.isApproved ? source.approvedBy : this.currentUserName()
              }
            : { isApproved: false, approvedDate: null, approvedBy: null }
        );
        this.clearPending(source.sourceName);
      },
      error: () => {
        this.error.set('עדכון האישור נכשל.');
        this.clearPending(source.sourceName);
      }
    });
  }

  private patchRow(source: SourceApproval, patch: Partial<SourceApproval>): void {
    this.sources.update(rows =>
      rows.map(row =>
        row.sourceType !== source.sourceType || row.sourceName !== source.sourceName
          ? row
          : { ...row, ...patch }
      )
    );
  }

  private readonly currentUserName = toSignal(
    this.displayLayout.loadUserId().pipe(map(id => id ?? null)),
    { initialValue: null }
  );

  private clearPending(sourceName: string): void {
    this.pendingNames.update(names => {
      const copy = new Set(names);
      copy.delete(sourceName);
      return copy;
    });
  }

  // ---------- צפייה ועריכה ----------

  readonly viewVisible = signal(false);
  readonly editVisible = signal(false);
  readonly activeSourceId = signal<number | null>(null);

  /** מספר המקור המוגדר עבור השורה — null כשהמקור טרם הוגדר */
  sourceIdOf(source: SourceApproval): number | null {
    return this.configuredIds().get(`${source.sourceType}|${source.sourceName}`) ?? null;
  }

  /** מיפוי "סוג|שם" למזהה ההגדרה — נטען מרשימת המקורות המאושרים */
  private readonly configuredIds = signal<ReadonlyMap<string, number>>(new Map());

  private loadConfiguredIds(): void {
    this.sourceCatalog.getApprovedSources().subscribe({
      next: list => {
        const map = new Map<string, number>();
        for (const item of list ?? []) {
          if (item.sourceId != null) {
            map.set(`${item.sourceType}|${item.sourceName}`, item.sourceId);
          }
        }
        this.configuredIds.set(map);
      }
    });
  }

  openView(source: SourceApproval): void {
    const id = this.sourceIdOf(source);
    if (id == null) {
      this.error.set('המקור טרם הוגדר — יש להוסיף אותו לפני הצפייה.');
      return;
    }
    this.activeSourceId.set(id);
    this.viewVisible.set(true);
  }

  openEdit(source: SourceApproval): void {
    const id = this.sourceIdOf(source);
    if (id == null) {
      this.error.set('המקור טרם הוגדר — יש להוסיף אותו לפני העריכה.');
      return;
    }
    this.activeSourceId.set(id);
    this.editVisible.set(true);
  }

  /** מעבר מהצפייה לעריכה */
  onEditRequested(id: number): void {
    this.viewVisible.set(false);
    this.activeSourceId.set(id);
    this.editVisible.set(true);
  }

  onSourceSaved(_sourceId: number): void {
    this.loadConfiguredIds();
    this.load();
  }
}
