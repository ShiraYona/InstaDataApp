import { Component, signal, computed, viewChild } from '@angular/core';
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

  readonly detailKey = signal<string | null>(null);

  /** הכרטיס שנבחר לפתיחת הפירוט — גיבוי לתצוגה אם הקריאה לשרת נכשלת */
  readonly detailCard = signal<MetricCard | null>(null);

  /** מצב פתיחת דיאלוג "נתון חדש" */
  readonly newDataVisible = signal<boolean>(false);

  /** טריגר לרענון הקובייה — עולה ב-1 בכל בקשת ריענון (כפתור הריענון או שמירה בדיאלוג) */
  readonly refreshToken = signal<number>(0);

  /** האם הקובייה מחשבת כעת — בזמן הזה כפתור הריענון disabled */
  readonly refreshing = computed(() => this.cube()?.refreshing() ?? false);

readonly period = signal<number | null>(null); 
  readonly searchMetricName = signal<string>('');

  /** מספר הכרטיסים בשורה — מגיע מהשרת לפי נתוני המשתמש, ולכן אינו קשיח כאן */
  readonly cardsPerRow = signal<number | null>(null);

  /** טווח התאריכים שמוחל גם על הפירוט — נגזר מהתקופה באותו אופן כמו בקובייה */
/** טווח התאריכים שמוחל גם על דיאלוג הפירוט בלבד */
readonly dateRange = computed(() => ControlPanelComponent.resolveRange(this.period()));

onFiltersChanged(state: FilterState): void {
  // אין לעדכן את התקופה מיד אם היא נשלחה כ-null (ריענון) — אחרת ה-HTML
  // יחזיר period=30 ויבטל את בקשת הרענון של הקובייה.
  if (state.period !== null) {
    this.period.set(state.period);
  }
  this.searchMetricName.set(state.searchMetricName);
}

private static resolveRange(period: number | null): { from: string | null; to: string | null } {
  if (period == null || period < 0) return { from: null, to: null };
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - (period - 1));   // ← תקון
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
