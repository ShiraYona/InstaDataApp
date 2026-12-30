import { Component, DestroyRef, QueryList, ViewChild, ViewChildren, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EMPTY, Subject, Subscription, catchError, finalize, map, merge, timer } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectButtonModule } from 'primeng/selectbutton';
import { SortIcon, Table, TableModule } from 'primeng/table';
import { SortMeta } from 'primeng/api';
import * as ExcelJS from 'exceljs';
import { ManagedDataSource } from '../shared/models/data-definition.model';
import { DataDefinitionService } from '../shared/services/data-definition.service';
import { AddDataSourcesComponent } from '../add-data-sources/add-data-sources.component';
import { ViewingDataSourcesComponent } from '../viewing-data-sources/viewing-data-sources.component';

interface TypeFilterOption {
  label: string;
  value: 'ALL' | 'TABLE' | 'PROCEDURE';
}

@Component({
  selector: 'app-management-data-sources',
  standalone: true,
  imports: [
    DatePipe,
    FormsModule,
    ButtonModule,
    InputTextModule,
    MessageModule,
    SelectButtonModule,
    TableModule,
    AddDataSourcesComponent,
    ViewingDataSourcesComponent
  ],
  templateUrl: './management-data-sources.component.html',
  styleUrl: './management-data-sources.component.scss'
})
export class ManagementDataSourcesComponent {
  private readonly dataDefinitions = inject(DataDefinitionService);
  private readonly destroyRef = inject(DestroyRef);

  readonly addDialogVisible = signal(false);

  readonly sources = signal<ManagedDataSource[]>([]);
  readonly loading = signal(false);
  readonly refreshing = signal(false);
  readonly exporting = signal(false);
  readonly error = signal<string | null>(null);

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

  private rowSearchText(source: ManagedDataSource): string {
    return [
      source.sourceName,
      source.sourceType,
      this.sourceTypeLabel(source.sourceType),
      source.outputType ? this.outputTypeLabel(source.outputType) : '',
      this.fieldsLabel(source),
      source.approvedBy,
      this.formatDate(source.approvedDate),
      this.formatDate(source.updatedDate)
    ]
      .filter((value): value is string => !!value)
      .join(' ')
      .toLocaleLowerCase();
  }

  sourceTypeLabel(sourceType: string): string {
    return String(sourceType).toUpperCase() === 'PROCEDURE' ? 'פרוצדורה' : 'טבלה';
  }

  outputTypeLabel(outputType: string): string {
    return String(outputType).toUpperCase() === 'SCALAR' ? 'ערך מחושב' : 'רשימת נתונים';
  }

  fieldsLabel(source: ManagedDataSource): string {
    return `${source.activeFieldCount} מתוך ${source.fieldCount} שדות`;
  }

  private formatDate(value: string | null): string {
    return value ? new DatePipe('he-IL').transform(value, 'dd/MM/yyyy') ?? '' : '';
  }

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
      this.dataDefinitions.getManagedSources()
    ).pipe(
      catchError(error => {
        this.error.set(this.loadErrorMessage(error));
        return EMPTY;
      }),
      finalize(() => {
        this.inFlight = null;
        this.loading.set(false);
        this.refreshing.set(false);
      })
    ).subscribe(result => {
      if (Array.isArray(result)) {
        this.sources.set(result as ManagedDataSource[]);
      }
    });
  }

  private loadErrorMessage(error: unknown): string {
    const status = (error as { status?: number } | null)?.status;

    if (status === 403) {
      return 'אין לך הרשאה לניהול מקורות מידע.';
    }
    if (status === 503) {
      return 'לא ניתן להתחבר למסד הנתונים. יש לוודא שהשירות פעיל.';
    }
    return 'טעינת מקורות הנתונים נכשלה.';
  }

  load(): void {
    this.loadTrigger.next(this.sources().length > 0);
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
  private originalOrder: ManagedDataSource[] = [];
  private isSorted = false;

  onSortChange(event: SortMeta): void {
    if (event.order === 0) {
      return;
    }

    const clicks = (this.sortClicks.get(event.field) ?? 0) + 1;
    this.sortClicks.set(event.field, clicks);

    if (clicks % 3 === 0) {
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

  openAddDialog(): void {
    this.addDialogVisible.set(true);
  }

  closeAddDialog(): void {
    this.addDialogVisible.set(false);
  }

  onSourceSaved(_sourceId: number): void {
    this.load();
  }
  async exportToExcel(): Promise<void> {
    if (this.exporting() || this.loading()) {
      return;
    }

    const rows: ManagedDataSource[] = Array.isArray(this.table?.value)
      ? this.table.value
      : this.filteredSources();

    if (rows.length === 0) {
      this.error.set('אין נתונים לייצוא.');
      return;
    }

    this.exporting.set(true);
    this.error.set(null);

    try {
      const headers = ['שם המקור', 'סוג המקור', 'סוג פלט', 'שדות זמינים', 'אושר ע"י', 'עודכן לאחרונה'];
      const widths = [28, 14, 16, 16, 20, 16];

      const book = new ExcelJS.Workbook();
      book.creator = 'InstaDataApp';
      book.created = new Date();

      const sheet = book.addWorksheet('מקורות נתונים', {
        views: [{ rightToLeft: true }]
      });

      sheet.columns = headers.map((header, index) => ({
        header,
        key: `c${index}`,
        width: widths[index],
        style: { alignment: { horizontal: 'right', readingOrder: 'rtl', vertical: 'middle' } }
      }));

      const headerRow = sheet.getRow(1);
      headerRow.font = { bold: true };
      headerRow.alignment = { horizontal: 'right', readingOrder: 'rtl', vertical: 'middle' };
      headerRow.height = 22;

      rows.forEach(source => {
        sheet.addRow([
          source.sourceName,
          this.sourceTypeLabel(source.sourceType),
          source.outputType ? this.outputTypeLabel(source.outputType) : '',
          this.fieldsLabel(source),
          source.approvedBy ?? '',
          this.formatDate(source.updatedDate)
        ]);
      });

      sheet.eachRow((row: ExcelJS.Row) => {
        row.alignment = { horizontal: 'right', readingOrder: 'rtl', vertical: 'middle' };
      });

      sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
      sheet.views = [{ rightToLeft: true, state: 'frozen', ySplit: 1 }];

      const buffer = await book.xlsx.writeBuffer();
      this.saveBlob(
        new Blob([buffer], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        }),
        `ניהול-מקורות-נתונים-${this.todayStamp()}.xlsx`
      );
    } catch {
      this.error.set('ייצוא הקובץ נכשל. נסה שוב מאוחר יותר.');
    } finally {
      this.exporting.set(false);
    }
  }

  private saveBlob(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private todayStamp(): string {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  }

  // ---------- צפייה ועריכה ----------

  readonly viewVisible = signal(false);
  readonly editVisible = signal(false);
  readonly activeSourceId = signal<number | null>(null);

  onViewSource(source: ManagedDataSource): void {
    if (source.sourceId == null) {
      this.error.set('המקור טרם הוגדר — אין מה להציג.');
      return;
    }
    this.activeSourceId.set(source.sourceId);
    this.viewVisible.set(true);
  }

  onEditSource(source: ManagedDataSource): void {
    if (source.sourceId == null) {
      this.error.set('המקור טרם הוגדר — יש להוסיף אותו לפני העריכה.');
      return;
    }
    this.activeSourceId.set(source.sourceId);
    this.editVisible.set(true);
  }

  /** מעבר מהצפייה לעריכה */
  onEditRequested(id: number): void {
    this.viewVisible.set(false);
    this.activeSourceId.set(id);
    this.editVisible.set(true);
  }

  onToggleSourceActive(_source: ManagedDataSource): void {
  }
}
