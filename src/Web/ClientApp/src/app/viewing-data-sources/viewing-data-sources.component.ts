import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { DialogModule } from 'primeng/dialog';
import { TooltipModule } from 'primeng/tooltip';
import { DataSourceDetails } from '../shared/models/data-definition.model';
import {
  FILTER_INPUT_TYPES, OUTPUT_TYPE_LABELS, SOURCE_TYPE_LABELS, VALUE_SOURCES, mapLabel, optionLabel
} from '../shared/models/data-source-labels';
import { SourceCatalogService } from '../shared/services/source-catalog.service';

/** דיאלוג צפייה במקור מידע — קריאה בלבד */
@Component({
  selector: 'app-viewing-data-sources',
  standalone: true,
  imports: [DatePipe, ButtonModule, MessageModule, TableModule, TagModule, DialogModule, TooltipModule],
  templateUrl: './viewing-data-sources.component.html',
  styleUrl: './viewing-data-sources.component.scss'
})
export class ViewingDataSourcesComponent {
  private readonly sourceCatalog = inject(SourceCatalogService);

  readonly visible = input(false);
  /** מספר המקור להצגה — נטען מחדש בכל פתיחה */
  readonly sourceId = input<number | null>(null);
  readonly visibleChange = output<boolean>();
  /** בקשת מעבר לעריכה מתוך מסך הצפייה */
  readonly editRequested = output<number>();

  readonly details = signal<DataSourceDetails | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly sourceTypeLabels = SOURCE_TYPE_LABELS;
  readonly outputTypeLabels = OUTPUT_TYPE_LABELS;

  readonly activeFields = computed(() => (this.details()?.fields ?? []).filter(f => f.isActive));
  readonly inactiveCount = computed(() => (this.details()?.fields ?? []).length - this.activeFields().length);

  constructor() {
    effect(() => {
      const open = this.visible();
      const id = this.sourceId();
      if (open && id != null) {
        this.load(id);
      }
    }, { allowSignalWrites: true });
  }

  load(id: number): void {
    this.loading.set(true);
    this.error.set(null);
    this.details.set(null);

    this.sourceCatalog.getSourceDetails(id).subscribe({
      next: details => {
        this.details.set(details);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('טעינת מקור המידע נכשלה.');
        this.loading.set(false);
      }
    });
  }

  close(): void {
    this.visibleChange.emit(false);
  }

  onVisibleChange(open: boolean): void {
    if (!open) {
      this.close();
    }
  }

  edit(): void {
    const id = this.details()?.sourceId;
    if (id != null) {
      this.editRequested.emit(id);
    }
  }

  sourceTypeLabel(value: string | null | undefined): string {
    return mapLabel(SOURCE_TYPE_LABELS, value);
  }

  outputTypeLabel(value: string | null | undefined): string {
    return mapLabel(OUTPUT_TYPE_LABELS, value);
  }

  filterInputLabel(value: string | null | undefined): string {
    return optionLabel(FILTER_INPUT_TYPES, value);
  }

  valueSourceLabel(value: string | null | undefined): string {
    return optionLabel(VALUE_SOURCES, value);
  }
}
