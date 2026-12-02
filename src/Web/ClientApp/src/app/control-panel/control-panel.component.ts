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
    this.period.set(state.period);
    this.searchMetricName.set(state.searchMetricName);
  }

  private static resolveRange(period: number | null): { from: string | null; to: string | null } {
    if (period == null || period < 0) return { from: null, to: null };
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - period - 1);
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

  openNewData(): void {
    this.newDataVisible.set(true);
  }

  onRefreshRequested(): void {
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
