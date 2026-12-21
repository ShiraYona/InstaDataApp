import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { EMPTY, Subject, Subscription, catchError, finalize, map, merge, timer } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectButtonModule } from 'primeng/selectbutton';
import { TableModule } from 'primeng/table';
import { TooltipModule } from 'primeng/tooltip';
import { SourceApproval } from '../shared/models/data-definition.model';
import { DisplayLayoutService } from '../shared/services/display-layout.service';
import { SourceCatalogService } from '../shared/services/source-catalog.service';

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
    TooltipModule
  ],
  templateUrl: './catalog-of-sources.component.html',
  styleUrl: './catalog-of-sources.component.scss'
})
export class CatalogOfSourcesComponent {
  private readonly sourceCatalog = inject(SourceCatalogService);
  private readonly displayLayout = inject(DisplayLayoutService);
  private readonly destroyRef = inject(DestroyRef);

  /** כל המקורות שנטענו מהשרת; הסינון מתבצע מקומית מעליהם */
  readonly sources = signal<SourceApproval[]>([]);
  /** טעינה ראשונה — הטבלה ריקה, ולכן מוצג סימון הטעינה שלה */
  readonly loading = signal(false);
  /** טעינה חוזרת מעל נתונים קיימים — פס דקיק בלבד, בלי להבהב */
  readonly refreshing = signal(false);
  readonly error = signal<string | null>(null);

  /** שמות האובייקטים ששינוי האישור שלהם נשלח כרגע — למניעת לחיצה כפולה */
  readonly pendingNames = signal<ReadonlySet<string>>(new Set());

  // ALL = הכול / TABLE / PROCEDURE
  readonly typeFilter = signal<'ALL' | 'TABLE' | 'PROCEDURE'>('ALL');

  readonly typeFilterOptions: TypeFilterOption[] = [
    { label: 'הכול', value: 'ALL' },
    { label: 'טבלאות', value: 'TABLE' },
    { label: 'פרוצדורות', value: 'PROCEDURE' }
  ];

  /** חיפוש חופשי לפי שם או סכימה — מסונן בצד הלקוח */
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
    return rows.filter(s =>
      String(s.sourceName ?? '').toLocaleLowerCase().includes(term) ||
      String(s.schemaName ?? '').toLocaleLowerCase().includes(term)
    );
  });

  readonly approvedCount = computed(() => this.sources().filter(s => s.isApproved).length);

  /** האם הטבלה באמת ריקה — רק אחרי שנטענו נתונים ואין שגיאה, ולעולם לא בזמן טעינה */
  readonly hasNoRows = computed(
    () => this.filteredSources().length === 0 && !this.loading() && !this.refreshing() && !this.error()
  );

  /**
   * מפעיל טעינה. בקשה חדשה בזמן שיש בקשה בתעופה מצטרפת אליה (merge),
   * כך שלחיצות/סינונים מהירים לא שולחים בקשות כפולות ולא מחליפים נתונים שוב.
   * בריענון ממתינים 250ms לפני הצגת הסימון, כדי שטעינה מהירה לא תהבהב כלל.
   */
  private readonly loadTrigger = new Subject<boolean>();
  private inFlight: Subscription | null = null;

  constructor() {
    this.loadTrigger.pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(refresh => this.startLoad(refresh));

    // טעינה ראשונית בכניסה למסך
    this.load();
  }

  private startLoad(refresh: boolean): void {
    if (this.inFlight) {
      return; // בקשה כבר רצה — התוצאה שלה מספיקה
    }

    // בריענון: אל תראה כלום ב-250ms הראשונים, ואז הדלק את הפס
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
      // רק מערך אמיתי מהשרת מחליף את הנתונים — לא "true" שהגיע מהטיימר
      if (Array.isArray(result)) {
        this.sources.set(result as SourceApproval[]);
      }
    });
  }

  load(): void {
    // ריענון: אם כבר יש נתונים — סימון עדין; אחרת טעינה ראשונה
    this.loadTrigger.next(this.sources().length > 0);
  }

  /** סינון לפי סוג — מקומי בלבד, בלי שליפה מהשרת */
  setTypeFilter(type: 'ALL' | 'TABLE' | 'PROCEDURE'): void {
    this.typeFilter.set(type);
  }

  onSearch(event: Event): void {
    this.searchTerm.set((event.target as HTMLInputElement).value);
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
        // מעדכנים רק את השורה הזו — אין שליפה מחדש של כל הקטלוג
        this.patchRow(source,
          next
            ? { isApproved: true, approvedDate: new Date().toISOString(), approvedBy: this.currentUserName() }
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
}
