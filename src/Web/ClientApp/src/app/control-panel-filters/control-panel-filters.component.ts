import { Component, DestroyRef, EventEmitter, inject, Input, OnInit, Output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { DataDefinitionService } from '../shared/services/data-definition.service';
import { DisplayLayoutService } from '../shared/services/display-layout.service';
import { Router } from '@angular/router';
import { DataCatalogClient } from '../web-api-client';

const DEFAULT_CARDS_PER_ROW = 4;

export interface FilterOption {
  label: string;
  value: number | null;
}

export interface FilterState {
  period: number | null;
  cardsPerRow: number | null;
  searchMetricName: string;
}

@Component({
  selector: 'app-control-panel-filters',
  standalone: true,
  imports: [FormsModule, ButtonModule, InputTextModule, SelectModule],
  templateUrl: './control-panel-filters.component.html',
  styleUrl: './control-panel-filters.component.scss'
})
export class ControlPanelFiltersComponent implements OnInit {
  /** שינוי סינון — ההורה מסנן מחדש את התצוגה */
  @Output() filtersChanged = new EventEmitter<FilterState>();

  /** בקשת ריענון — ההורה מפעיל שליפה מחדש מהשרת של כל הכרטיסים */
  @Output() refreshRequested = new EventEmitter<void>();

  /** החישוב ברקע — בזמן הזה כפתור הריענון מוצג disabled (סעיף 6.2.5.6) */
  @Input() refreshing = false;

  @Output() cardsPerRowChanged = new EventEmitter<number | null>();
  @Output() layoutManagementRequested = new EventEmitter<void>();

  /** הקלדה בשדה החיפוש — ההורה גולל לראש הקובייה (בשונה משינוי סינון אחר) */
  @Output() searchQueryChanged = new EventEmitter<string>();

  private readonly dataCatalogClient = inject(DataCatalogClient);
  private readonly layoutService = inject(DisplayLayoutService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);

  private readonly dataDefinitionService = inject(DataDefinitionService);


  period: number = 30;
  private savedPeriod: number = 30;
  cardsPerRow: number = DEFAULT_CARDS_PER_ROW;
  private savedCardsPerRow: number | null = null;
  searchMetricName = '';
 
   periodOptions: FilterOption[] = [
  ];
  readonly cardsPerRowOptions: FilterOption[] = [
    { label: '2 כרטיסים', value: 2 },
    { label: '3 כרטיסים', value: 3 },
    { label: '4 כרטיסים', value: 4 }
  ];
    ngOnInit(): void {
    // "תקופת נתונים" — מהטבלה בלבד (מספר ימים), בלי "טווח תאריכים".
    // ה-ngModel מקבל מספר ימים, ולכן period נשאר תקין גם כשהאפשרויות מגיעות באיחור.
    this.dataDefinitionService
      .getDateRangeTypes()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: options => {
          this.periodOptions = options
            .map(o => ({ label: o.label, value: Number(o.value) }))
            .filter(o => Number.isFinite(o.value) && o.value > 0);
        },
        error: () => { /* הרשימה נשארת ריקה — הסינון עצמו ממשיך לעבוד */ }
      });

    this.layoutService
      .loadCardsPerRow()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(value => {
        this.savedCardsPerRow = value ?? DEFAULT_CARDS_PER_ROW;
        this.cardsPerRow = this.savedCardsPerRow;
        this.onFilterChange();
      });

    // תקופת נתונים של המשתמש — ברירת מחדל 30 כשאין הגדרה
    this.layoutService
      .loadPeriod()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(days => {
        this.savedPeriod = days;
        this.period = days;
        this.onFilterChange();
      });
  }


  onFilterChange(): void {
    // שינוי "תקופת נתונים" נשמר לשרת מיד
    if (this.period !== this.savedPeriod) {
      this.savedPeriod = this.period;
      this.layoutService
        .savePeriod(this.period)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({ error: () => { /* נשמור להזדמנות הבאה */ } });
    }

    this.cardsPerRowChanged.emit(this.cardsPerRow);
    this.filtersChanged.emit(this.currentState());
  }

  /** הקלדה בחיפוש — מפעיל סינון וגם מסמן להורה לגלול לראש הקובייה */
  onSearchChange(): void {
    this.onFilterChange();
    this.searchQueryChanged.emit(this.searchMetricName.trim());
  }

  refresh(): void {
    // ריענון אינו משנה הגדרות תצוגה, תקופה או טקסט חיפוש — רק מפעיל שליפה מחדש מהשרת
    if (this.refreshing) return;
    this.refreshRequested.emit();
  }

  private currentState(): FilterState {
    return {
      period: this.period,
      cardsPerRow: this.cardsPerRow,
      searchMetricName: this.searchMetricName.trim()
    };
  }
}
