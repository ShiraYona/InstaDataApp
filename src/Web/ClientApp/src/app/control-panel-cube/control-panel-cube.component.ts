import { DecimalPipe, NgClass } from '@angular/common';
import { Component, Input, SimpleChanges, inject, OnChanges, OnInit, output, signal, computed } from '@angular/core';
import { Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { catchError, debounceTime, finalize, switchMap, timeout } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ControlPanel } from '../shared/services/control-panel';
import { CubeMetric, CubeStatus } from '../shared/models/controlPanel/CubeMetric';
import { MetricCard } from '../shared/models/controlPanel/MetricCard';

/** נירמול טקסט לחיפוש: בלי רווחי קצה, באותיות קטנות — כדי ש-A/a יימצאו אותו דבר */
function normalizeSearch(text: string | null | undefined): string {
  return (text ?? '').trim().toLowerCase();
}

@Component({
  selector: 'app-control-panel-cube',
  standalone: true,
  imports: [DecimalPipe, NgClass],
  templateUrl: './control-panel-cube.component.html',
  styleUrl: './control-panel-cube.component.scss'
})
export class ControlPanelCubeComponent implements OnInit, OnChanges {
  private readonly controlPanel = inject(ControlPanel);
  private readonly router = inject(Router);

  /** כל הכרטיסים מהשרת — הבסיס לסינון המקומי */
  private readonly allMetrics = signal<CubeMetric[]>([]);

  /** טקסט החיפוש — מגיע מהפילטרים, ומסנן את הכרטיסים בזיכרון */
  private readonly searchTerm = signal('');

  /** הכרטיסים המוצגים — מסוננים אוטומטית בכל שינוי ברשימה או בחיפוש */
  readonly metrics = computed(() => {
    const q = normalizeSearch(this.searchTerm());
    const rows = this.allMetrics();
    return q ? rows.filter(r => normalizeSearch(r.title).includes(q)) : rows;
  });

  readonly loading = signal(true);
  readonly error = signal(false);
  /** רענון כשיש כבר כרטיסים — התוכן נשאר, רק מושהה */
  readonly refreshing = signal(false);

  @Input() columns = 4;

  /** התקופה שנבחרה בסינון — null פירושו "כל כרטיס לפי ברירת המחדל שלו" (רענון) */
  @Input() period: number | null = null;

  // @Input() fromDate: string | null = null;
  // @Input() toDate: string | null = null;
  @Input() searchMetricName = '';
@Input() refreshToken = 0;

  /** הסתיים החישוב של כל הכרטיסים — ההורה משחרר את כפתור הריענון */
  readonly refreshFinished = output<void>();

  readonly alertRule = output<string>();
  readonly target = output<string>();
  readonly drill = output<string>();

  /** כרטיס הפירוט — מוחזר כ-DTO המקורי כדי שהדיאלוג יוכל להציג גיבוי אם הפירוט נכשל */
  readonly detail = output<MetricCard>();

  /** הכרטיסים המקוריים מהשרת לפי key — לשליפת הכרטיס שנבחר לפירוט */
  private readonly rawByKey = signal<Map<string, MetricCard>>(new Map());

  /** הכרטיס המקורי של הפירוט הנוכחי */
  cardByKey(key: string): MetricCard | null {
    return this.rawByKey().get(key) ?? null;
  }

  /** מקור השינויים בפילטרים — debounce + switchMap מונעים בקשות כפולות ותשובות מיושנות */
  private readonly filter$ = new Subject<{ period: number | null; fromDate: string | null; toDate: string | null }>();

  constructor() {
    this.filter$
      .pipe(
        debounceTime(300),
        switchMap(f => {
          // טעינה ראשונית — אין מה להציג, מציגים "טוען"
          // רענון — הכרטיסים הקיימים נשארים על המסך
          if (this.allMetrics().length === 0) {
            this.loading.set(true);
          } else {
            this.refreshing.set(true);
          }
          this.error.set(false);

          // שליפה אחת מהשרת של כל הכרטיסים — כל כרטיס מחושב בשרת באופן עצמאי,
          // כך כשל של כרטיס אחד אינו מפיל את הקריאה ואינו עוצר את יתר הכרטיסים
          return this.controlPanel.getCards(f.period, f.fromDate, f.toDate).pipe(
            timeout(60000),
            catchError(() => {
              // כשל כללי: מסמנים שגיאה רק כשאין כרטיסים להציג — אחרת לא מוחקים את הקיימים
              this.error.set(this.allMetrics().length === 0);
              return of(null);
            }),
            finalize(() => {
              this.loading.set(false);
              this.refreshing.set(false);
              this.refreshFinished.emit();
            })
          );
        }),
        takeUntilDestroyed()
      )
      .subscribe(rows => {
        // rows === null — הבקשה נכשלה: שומרים את הכרטיסים הקודמים במקומם
        if (rows === null) return;
        this.rawByKey.set(new Map(rows.map(row => [row.key ?? '', row])));
        this.allMetrics.set(rows.map(row => this.toCubeMetric(row)));
        this.error.set(false);
      });
  }
  ngOnInit(): void {
    // ממתינים לטווח מהסינון (period מוזן ע"י ההורה אחרי loadPeriod).
    // אין בקשה "ריקה" בטעינה — היא הייתה מציגה ברירות מחדל ואחר כך "מדלגת" לתקופה הנכונה.
  }

ngOnChanges(changes: SimpleChanges): void {
  if (changes['searchMetricName']) {
    this.searchTerm.set(this.searchMetricName ?? '');
  }

  // ריענון גובר על כל שינוי אחר באותו מחזור — ושולח בקשה אחת בלבד.
  // ה-period שמגיע בהורָה באותו רגע (null) לא מפעיל בקשה נוספת.
  if (changes['refreshToken'] && !changes['refreshToken'].firstChange) {
    this.filter$.next({ period: null, fromDate: null, toDate: null });
    return;
  }

  // firstChange מדולג: בטעינה הראשונה period עוד null (הסינון טרם סיים loadPeriod),
  // ושליחת טווח ריק הייתה מציגה ברירות מחדל ואחר כך "מדלגת" לתקופה הנכונה.
  if (changes['period'] && !changes['period'].firstChange) {
    // period === null → ריענון (אין טווח) ; אחרת טווח לפי התקופה
    if (this.period == null || this.period < 0) {
      this.filter$.next({ period: null, fromDate: null, toDate: null });
      return;
    }
    const { from, to } = this.resolveRange();
    this.filter$.next({ period: this.period, fromDate: from, toDate: to });
  }
}

/** טווח: [today - (period - 1), today] — זהה לחישוב של ההורה */
private resolveRange(): { from: string | null; to: string | null } {
  if (this.period == null || this.period < 0) {
    return { from: null, to: null };
  }
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - (this.period - 1));
  return { from: this.toIso(from), to: this.toIso(to) };
}

  private toIso(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  retry(): void {
    this.filter$.next({ period: null, fromDate: null, toDate: null });
  }

  openDetails(key: string): void {
    const card = this.cardByKey(key);
    if (card) this.detail.emit(card);
  }

  goToDetail(id: number) {
    this.router.navigate(['/detailed-dialogue', id]);
  }

  /** מיפוי DTO מהשרת למודל התצוגה של הקובייה */
  private toCubeMetric(row: MetricCard): CubeMetric {
    return {
      key: row.key ?? '',
      title: row.title ?? '',
      icon: row.icon?.trim() || 'pi pi-question-circle',
      value: row.value ?? '',
      unit: row.unit ?? undefined,
      source: row.source ?? '',
      trend: row.trend ?? 0,
      hasComparison: row.hasComparison,
      trendPositive: row.trendPositive ?? false,
      status: (row.status ?? 'ok') as CubeStatus,
      updated: row.updated ?? false,
      groupFieldLabel: row.groupFieldLabel ?? undefined,
      groupValue: row.groupValue ?? undefined,
      groups: row.groups ?? undefined,
      signType: row.signType ?? undefined,
      targetText: row.targetText ?? undefined
    };
  }
}
