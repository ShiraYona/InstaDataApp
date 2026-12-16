import { Component, signal, computed, viewChild, ElementRef } from '@angular/core';
import { RouterModule } from '@angular/router';
import { Button } from 'primeng/button';
import { AddingNewDataEntryComponent } from '../adding-new-data-entry/adding-new-data-entry.component';
import { ControlPanelCubeComponent } from '../control-panel-cube/control-panel-cube.component';
import { ControlPanelFiltersComponent, FilterState } from '../control-panel-filters/control-panel-filters.component';
import { DetailedDialogueComponent } from '../detailed-dialogue/detailed-dialogue.component';
import { MetricCard } from '../shared/models/controlPanel/MetricCard';

@Component({
  selector: 'app-control-panel',
  standalone: true,
  imports: [
    Button,
    RouterModule,
    DetailedDialogueComponent,
    ControlPanelCubeComponent,
    ControlPanelFiltersComponent,
    AddingNewDataEntryComponent
  ],
  templateUrl: './control-panel.component.html',
  styleUrl: './control-panel.component.scss'
})
export class ControlPanelComponent {
  private readonly cube = viewChild(ControlPanelCubeComponent);

  /** אלמנט ה-DOM של הקובייה — ממנו מחפשים את מיכל הגלילה */
  private readonly cubeHost = viewChild(ControlPanelCubeComponent, { read: ElementRef<HTMLElement> });

  /** אלמנט ה-DOM של הסרגל הדביק — גובהו קובע את נקודת העצירה */
  private readonly filtersHost = viewChild(ControlPanelFiltersComponent, { read: ElementRef<HTMLElement> });

  readonly detailKey = signal<string | null>(null);

  readonly detailMetricId = computed<number | null>(() => {
    const key = this.detailKey();
    const n = key == null ? NaN : Number(key);
    return Number.isInteger(n) ? n : null;
  });

  readonly detailCard = signal<MetricCard | null>(null);

  readonly newDataVisible = signal<boolean>(false);

  readonly refreshToken = signal<number>(0);

  readonly refreshing = computed(() => this.cube()?.refreshing() ?? false);
  readonly period = signal<number | null>(null);
  readonly searchMetricName = signal<string>('');

  readonly cardsPerRow = signal<number | null>(null);

  readonly dateRange = computed(() => ControlPanelComponent.resolveRange(this.period()));

  onFiltersChanged(state: FilterState): void {
    // אין השוואה לערך הקיים: set עם אותו ערך מחושב אינו מפעיל ngOnChanges בקובייה,
    // ולכן המילוי הראשוני (period עוד null) היה נבלע בלי שהקובייה תבקש את התקופה.
    if (state.period !== null) {
      this.period.set(state.period);
    }
    this.searchMetricName.set(state.searchMetricName);
  }

  private scrollPending = false;
  private requestScroll(): void {
    this.scrollPending = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!this.scrollPending) return;
      this.scrollPending = false;
      this.scrollToCubeTop();
    }));
  }

  /** הקובייה סיימה טעינה — אם הנתונים הגיעו באיחור, הגלילה מתבצעת עכשיו */
  onCubeRefreshed(): void {
    this.requestScroll();
  }

  /** גולל לראש הכרטיסים, כך שהם נוחתים 8px מתחת לסרגל הסינונים הדביק */
  private scrollToCubeTop(): void {
    const cubeEl = this.cubeHost()?.nativeElement;
    if (!cubeEl) return;

    const startEl = (cubeEl.querySelector('.cube-cards') as HTMLElement | null) ?? cubeEl;
    const filtersHeight = this.filtersHost()?.nativeElement.getBoundingClientRect().height ?? 0;

    const container = this.getScrollContainer();
    // מיקום הכרטיסים ביחס לתוכן המיכל (ולא ביחס לחלון)
    const topInContainer =
      startEl.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      container.scrollTop;

    const target = Math.max(topInContainer - filtersHeight - 8, 0);
    container.scrollTo({ top: target, behavior: 'auto' });
  }

  /** מיכל הגלילה האמיתי — העמוד עצמו לא גולל, אלא `.page-contect` ש-overflow-y שלו auto */
  private getScrollContainer(): HTMLElement {
    let el: HTMLElement | null = this.cubeHost()?.nativeElement ?? null;
    while (el && el !== document.documentElement) {
      const overflowY = getComputedStyle(el).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') return el;
      el = el.parentElement;
    }
    return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
  }

  /** הקלדה בשדה החיפוש — גלילה לראש הקובייה */
  onSearchQueryChanged(): void {
    this.requestScroll();
  }

  private static resolveRange(period: number | null): { from: string | null; to: string | null } {
    if (period == null || period < 0) return { from: null, to: null };
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - (period - 1));
    return { from: ControlPanelComponent.toIso(from), to: ControlPanelComponent.toIso(to) };
  }

  private static toIso(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  onCardsPerRowChanged(cardsPerRow: number | null): void {
    this.cardsPerRow.set(cardsPerRow);
    this.requestScroll();
  }

  openDetail(card: MetricCard): void {
    this.detailCard.set(card);
    this.detailKey.set(card.key ?? null);
  }

  closeDetail(): void {
    this.detailKey.set(null);
    this.detailCard.set(null);
  }

/** לחיצה על "ריענון" — כל נתון לפי ברירת המחדל שלו, והתקופה בתצוגה חוזרת ל-30 */
onRefreshRequested(): void {
  this.period.set(null);          // מאפס את הסינון הידני
  this.refreshToken.update(value => value + 1);
}

  /** פתיחת דיאלוג יצירת נתון חדש */
  openNewDataDialog(): void {
    this.newDataVisible.set(true);
  }

  /** אחרי שמירה מוצלחת — סגירת הדיאלוג ורענון הקובייה */
  onDataSaved(_id: number): void {
    this.newDataVisible.set(false);
    this.refreshToken.update(value => value + 1);
  }
}
