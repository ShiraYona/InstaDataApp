import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SelectModule } from 'primeng/select';
import { TableModule } from 'primeng/table';
import { InputTextModule } from 'primeng/inputtext';
import { CheckboxModule } from 'primeng/checkbox';
import { RadioButtonModule } from 'primeng/radiobutton';
import { ButtonModule } from 'primeng/button';
import { TagModule } from 'primeng/tag';
import { MessageModule } from 'primeng/message';
import { DialogModule } from 'primeng/dialog';
import { TooltipModule } from 'primeng/tooltip';
import {
  DataCatalogClient, DataSourceFieldDto, DataSourceFieldInput, DataSourceParameterInput, SaveDataSourceCommand
} from '../web-api-client';
import {
  FILTER_INPUT_TYPES, OUTPUT_TYPE_LABELS, SOURCE_TYPE_LABELS, VALUE_SOURCES
} from '../shared/models/data-source-labels';
import { DataSourceDetails, DataSourceParameter } from '../shared/models/data-definition.model';
import { SourceCatalogService } from '../shared/services/source-catalog.service';

const NUMERIC_TYPES = /^(int|bigint|smallint|tinyint|decimal|numeric|money|smallmoney|float|real)$/i;
const DATE_TYPES = /^(date|datetime|datetime2|smalldatetime|datetimeoffset)$/i;

/** שורה בטבלת השדות — כל מה שנשמר ב-CTRL_DataSourceFields */
export interface FieldRow {
  fieldName: string;
  displayName: string;
  dataType: string;
  isActive: boolean;
  isVisible: boolean;
  isFilterable: boolean;
  isGroupable: boolean;
  isSummable: boolean;
  isNullable: boolean | null;
  filterInputType: string | null;
  valueSource: string | null;
  displayOrder: number;
}

@Component({
  selector: 'app-add-data-sources',
  standalone: true,
  imports: [
    FormsModule, SelectModule, TableModule, InputTextModule,
    CheckboxModule, RadioButtonModule, ButtonModule, TagModule, MessageModule,
    DialogModule, TooltipModule
  ],
  templateUrl: './add-data-sources.component.html',
  styleUrl: './add-data-sources.component.scss'
})
export class AddDataSourcesComponent {
  private readonly client = inject(DataCatalogClient);
  private readonly sourceCatalog = inject(SourceCatalogService);

  /** האם הדיאלוג פתוח — נשלט על ידי המסך המארח */
  readonly visible = input(false);
  /** מספר המקור לעריכה — null = הוספת מקור חדש */
  readonly editSourceId = input<number | null>(null);
  readonly visibleChange = output<boolean>();
  /** נשלח אחרי שמירה מוצלחת, כדי שהמסך המארח ירענן את הרשימה */
  readonly saved = output<number>();

  /** מצב עריכה — נקבע לפי מספר המקור שנשלח */
  readonly isEdit = computed(() => this.editSourceId() != null);
  readonly title = computed(() => (this.isEdit() ? 'עריכת מקור מידע' : 'הוספת מקור מידע'));
  readonly subtitle = computed(() => (this.isEdit()
    ? 'עדכון ההגדרה של מקור המידע. סוג המקור והאובייקט במסד אינם ניתנים לשינוי.'
    : 'בחירת מקור מאושר והגדרת פרטי המידע שלו.'));

  readonly filterInputTypes = FILTER_INPUT_TYPES;
  readonly valueSources = VALUE_SOURCES;
  readonly sourceTypeLabels = SOURCE_TYPE_LABELS;
  readonly outputTypeLabels = OUTPUT_TYPE_LABELS;

  /** כל המקורות המאושרים — כולל אלה שכבר הוגדרו */
  readonly allSources = signal<{
    label: string; value: string; sourceType: string; schemaName: string;
    isConfigured: boolean; configuredCount: number; sourceId: number | null;
  }[]>([]);
  /** לבחירה בהוספה — רק מקורות שטרם הוגדרו */
  readonly sources = computed(() => this.allSources().filter(s => !s.isConfigured));
  readonly selectedKey = signal<string | null>(null);
  /** שם לתצוגה של הטבלה / הפרוצדורה — נשמר ב-CTRL_DataSources.SourceName */
  readonly sourceName = signal('');
  readonly outputType = signal<'ROWS' | 'SCALAR'>('ROWS');
  readonly fields = signal<FieldRow[]>([]);
  /** הפרמטרים שנשמרו — נשלחים חזרה כפי שהם בעריכה (אין להם ממשק עריכה) */
  private readonly savedParameters = signal<DataSourceParameter[]>([]);

  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly validationOpen = signal(false);
  readonly validationMessages = signal<string[]>([]);

  /** המקור הנבחר — נגזר מהמפתח */
  readonly selected = computed(() => this.allSources().find(s => s.value === this.selectedKey()) ?? null);
  readonly sourceType = computed(() => (this.selected() ?? this.editSource())?.sourceType ?? 'TABLE');
  readonly isProcedure = computed(() => this.sourceType() === 'PROCEDURE');
  readonly objectLabel = computed(() => {
    const s = this.selected() ?? this.editSource();
    return s ? `${s.schemaName}.${s.label}` : '';
  });

  /** המקור שנטען לעריכה — שם פיזי וסוג, גם כשאינו ברשימת ההוספה */
  readonly editSource = signal<{
    label: string; value: string; sourceType: string; schemaName: string;
    isConfigured: boolean; configuredCount: number; sourceId: number | null;
  } | null>(null);

  readonly activeCount = computed(() => this.fields().filter(f => f.isActive).length);
  readonly allActive = computed(() => this.fields().length > 0 && this.activeCount() === this.fields().length);

  constructor() {
    this.loadSources();

    // בכל פתיחה: במצב עריכה טוענים את ההגדרה הקיימת, אחרת מאפסים לטופס הוספה
    effect(() => {
      if (!this.visible()) {
        return;
      }
      const id = this.editSourceId();
      if (id != null) {
        this.loadForEdit(id);
      } else {
        this.reset();
      }
    }, { allowSignalWrites: true });
  }

  /**
   * טעינת ההגדרה הקיימת לטופס העריכה.
   * מוצגים כל השדות של הטבלה בפועל; השדות שנשמרו מסומנים כבשימוש,
   * וכל שדה אחר בטבלה מוצג כ"לא מאושר" וניתן להוסיף אותו.
   */
  private loadForEdit(sourceId: number): void {
    this.reset();
    this.loading.set(true);

    this.sourceCatalog.getSourceDetails(sourceId).subscribe({
      next: details => {
        this.applyDetails(details);
        this.loadTableFields(details);
      },
      error: () => {
        this.error.set('טעינת מקור המידע נכשלה.');
        this.loading.set(false);
      }
    });
  }

  private loadTableFields(details: DataSourceDetails): void {
    this.client.getApprovedSourceFields(details.schemaName, details.objectName, details.sourceType).subscribe({
      next: list => {
        this.fields.set(this.mergeFields(list ?? [], details.fields));
        this.loading.set(false);
      },
      error: () => {
        // הטבלה לא זמינה — מציגים לפחות את מה שנשמר
        this.fields.set(details.fields.map((f, index) => ({
          fieldName: f.fieldName,
          displayName: f.displayName ?? '',
          dataType: f.dataType ?? '',
          isActive: f.isActive,
          isVisible: f.isVisible,
          isFilterable: f.isFilterable,
          isGroupable: f.isGroupable,
          isSummable: f.isSummable,
          isNullable: f.isNullable,
          filterInputType: f.filterInputType,
          valueSource: f.valueSource,
          displayOrder: f.displayOrder || index + 1
        })));
        this.loading.set(false);
      }
    });
  }

  /** איחוד שדות הטבלה עם ההגדרה השמורה — לפי שם השדה */
  private mergeFields(tableFields: DataSourceFieldDto[], saved: DataSourceDetails['fields']): FieldRow[] {
    const savedByName = new Map(saved.map(f => [f.fieldName.toUpperCase(), f]));

    const rows = tableFields.map((f, index) => {
      const row = this.toFieldRow(f, index);
      const match = savedByName.get(row.fieldName.toUpperCase());
      if (!match) {
        return row;
      }
      savedByName.delete(row.fieldName.toUpperCase());
      return {
        ...row,
        displayName: match.displayName ?? '',
        isActive: match.isActive,
        isVisible: match.isVisible,
        isFilterable: match.isFilterable,
        isGroupable: match.isGroupable,
        isSummable: match.isSummable,
        isNullable: match.isNullable,
        filterInputType: match.filterInputType,
        valueSource: match.valueSource
      };
    });

    // שדה שנשמר אך אינו קיים יותר בטבלה — מוצג בסוף כדי שלא ייעלם בשקט
    for (const match of savedByName.values()) {
      rows.push({
        fieldName: match.fieldName,
        displayName: match.displayName ?? '',
        dataType: match.dataType ?? '',
        isActive: match.isActive,
        isVisible: match.isVisible,
        isFilterable: match.isFilterable,
        isGroupable: match.isGroupable,
        isSummable: match.isSummable,
        isNullable: match.isNullable,
        filterInputType: match.filterInputType,
        valueSource: match.valueSource,
        displayOrder: rows.length + 1
      });
    }

    return rows;
  }

  private applyDetails(details: DataSourceDetails): void {
    // המפתח נבנה מהשם הפיזי (ObjectName) — ולא משם התצוגה (SourceName)
    this.selectedKey.set(`${details.sourceType}|${details.objectName}`);
    this.savedParameters.set(details.parameters ?? []);
    this.editSource.set({
      label: details.objectName,
      value: `${details.sourceType}|${details.objectName}`,
      sourceType: details.sourceType,
      schemaName: details.schemaName,
      isConfigured: true,
      configuredCount: 1,
      sourceId: details.sourceId
    });
    this.sourceName.set(details.sourceName);
    this.outputType.set(details.outputType === 'SCALAR' ? 'SCALAR' : 'ROWS');
    this.fields.set(details.fields.map((f, index) => ({
      fieldName: f.fieldName,
      displayName: f.displayName ?? '',
      dataType: f.dataType ?? '',
      isActive: f.isActive,
      isVisible: f.isVisible,
      isFilterable: f.isFilterable,
      isGroupable: f.isGroupable,
      isSummable: f.isSummable,
      isNullable: f.isNullable,
      filterInputType: f.filterInputType,
      valueSource: f.valueSource,
      displayOrder: f.displayOrder || index + 1
    })));
  }

  /** סגירת הדיאלוג — מודיע למסך המארח ומאפס את הטופס */
  close(): void {
    this.visibleChange.emit(false);
    this.reset();
  }

  /** סגירה דרך ה-X / מקש Escape */
  onVisibleChange(open: boolean): void {
    if (!open) {
      this.close();
    }
  }

  /** INT ומשפחתו בלבד — בשדות אחרים האפשרות לא מוצגת בכלל */
  isNumeric(dataType: string): boolean {
    return NUMERIC_TYPES.test((dataType ?? '').trim());
  }

  loadSources(): void {
    this.loading.set(true);
    this.error.set(null);

    this.client.getApprovedSources().subscribe({
      next: list => {
        this.allSources.set((list ?? []).map(s => ({
          label: s.sourceName ?? '',
          value: `${s.sourceType}|${s.sourceName}`,
          sourceType: s.sourceType ?? 'TABLE',
          schemaName: s.schemaName ?? 'dbo',
          isConfigured: s.isConfigured ?? false,
          configuredCount: s.configuredCount ?? 0,
          sourceId: s.sourceId ?? null
        })));
        this.loading.set(false);
      },
      error: () => {
        this.error.set('טעינת המקורות המאושרים נכשלה.');
        this.loading.set(false);
      }
    });
  }

  onSourceChange(): void {
    const source = this.selected();
    this.fields.set([]);
    this.error.set(null);

    if (!source) {
      return;
    }

    // טבלה מחזירה תמיד רשימת נתונים
    if (source.sourceType === 'TABLE') {
      this.outputType.set('ROWS');
    }

    this.loading.set(true);
    this.client.getApprovedSourceFields(source.schemaName, source.label, source.sourceType).subscribe({
      next: list => {
        this.fields.set((list ?? []).map((f, index) => this.toFieldRow(f, index)));
        this.loading.set(false);
      },
      error: () => {
        this.error.set('שליפת השדות של המקור נכשלה.');
        this.loading.set(false);
      }
    });
  }

  setAllActive(value: boolean): void {
    this.fields.update(rows => rows.map(r => ({
      ...r,
      isActive: value,
      // שדה שאינו בשימוש לא נשאר עם הגדרות סינון
      isFilterable: value ? r.isFilterable : false,
      isGroupable: value ? r.isGroupable : false,
      isSummable: value ? r.isSummable : false
    })));
  }

  onActiveChange(row: FieldRow): void {
    if (!row.isActive) {
      row.isFilterable = false;
      row.isGroupable = false;
      row.isSummable = false;
    }
  }

  onFilterableChange(row: FieldRow): void {
    if (!row.isFilterable) {
      row.filterInputType = null;
      row.valueSource = null;
    } else if (!row.filterInputType) {
      row.filterInputType = this.defaultInputType(row.dataType);
    }
  }

  onFilterInputTypeChange(row: FieldRow): void {
    if (row.filterInputType !== 'LIST') {
      row.valueSource = null;
    }
  }

  save(): void {
    // במצב עריכה המקור נשמר לפי ההגדרה שנטענה — גם אם הוא אינו ברשימת ההוספה
    const source = this.isEdit() ? this.editSource() : this.selected();
    if (!source) {
      this.showValidation(['יש לבחור מקור מאושר.']);
      return;
    }

    const messages = this.validate(source.sourceType);
    if (messages.length > 0) {
      this.showValidation(messages);
      return;
    }

    this.saving.set(true);
    this.error.set(null);

    this.client.saveDataSource(new SaveDataSourceCommand({
      // במצב עריכה שולחים את המזהה — השרת מעדכן במקום ליצור מקור חדש
      sourceId: this.editSourceId() ?? undefined,
      sourceName: this.sourceName().trim(),
      sourceType: source.sourceType,
      schemaName: source.schemaName,
      objectName: source.label,
      outputType: source.sourceType === 'TABLE' ? 'ROWS' : this.outputType(),
      // חייבים מופעי DataSourceFieldInput — ל-toJSON של הבקשה יש item.toJSON()
      fields: this.fields().map((f, index) => new DataSourceFieldInput({
        fieldName: f.fieldName,
        displayName: f.displayName.trim(),
        dataType: f.dataType,
        isActive: f.isActive,
        isVisible: f.isActive && f.isVisible,
        isFilterable: f.isActive && f.isFilterable,
        isGroupable: f.isActive && f.isGroupable,
        isSummable: f.isActive && f.isSummable,
        isNullable: f.isNullable ?? undefined,
        filterInputType: f.isActive && f.isFilterable ? f.filterInputType ?? undefined : undefined,
        valueSource: f.isActive && f.isFilterable && f.filterInputType === 'LIST' ? f.valueSource ?? undefined : undefined,
        displayOrder: index + 1
      })),
      // בעריכה נשמרים הפרמטרים הקיימים — אחרת הם נמחקים בשמירה
      parameters: this.savedParameters().map(p => new DataSourceParameterInput({
        parameterName: p.parameterName,
        parameterType: p.parameterType,
        isRequired: p.isRequired,
        parameterValue: p.parameterValue ?? undefined,
        displayOrder: p.displayOrder
      }))
    })).subscribe({
      next: (sourceId: number) => {
        this.saving.set(false);
        this.saved.emit(sourceId);
        this.close();
        this.loadSources();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.error.set(this.readError(err));
      }
    });
  }

  reset(): void {
    this.editSource.set(null);
    this.savedParameters.set([]);
    this.selectedKey.set(null);
    this.sourceName.set('');
    this.outputType.set('ROWS');
    this.fields.set([]);
    this.error.set(null);
  }

  private validate(sourceType: string): string[] {
    const messages: string[] = [];
    const name = this.sourceName().trim();

    if (!name) {
      messages.push('יש להזין שם לתצוגה.');
    } else if (name.length > 150) {
      messages.push('השם ארוך מדי — עד 150 תווים.');
    }

    const active = this.fields().filter(f => f.isActive);
    if (active.length === 0) {
      messages.push('יש לבחור לפחות פרט מידע אחד לשימוש.');
    }

    for (const f of active) {
      if (!f.displayName.trim()) {
        messages.push(`לשדה ${f.fieldName} חסר שם תצוגה.`);
      }

      if (f.isSummable && !this.isNumeric(f.dataType)) {
        messages.push(`שדה ${f.fieldName} אינו מספרי ולכן אינו יכול לשמש לסכימה.`);
      }

      if (f.isFilterable && !f.filterInputType) {
        messages.push(`יש לבחור סוג קלט לסינון עבור ${f.fieldName}.`);
      }

      if (f.isFilterable && f.filterInputType === 'LIST' && !f.valueSource) {
        messages.push(`יש לבחור מקור ערכים עבור ${f.fieldName}.`);
      }
    }

    if (sourceType === 'TABLE' && this.outputType() !== 'ROWS') {
      messages.push('טבלה מחזירה תמיד רשימת נתונים.');
    }

    return messages;
  }

  private toFieldRow(f: DataSourceFieldDto, index: number): FieldRow {
    const dataType = f.dataType ?? '';
    return {
      fieldName: f.fieldName ?? '',
      // ריק בכוונה — השם לתצוגה מוזן על ידי המשתמש (השדה מציג placeholder)
      displayName: '',
      dataType,
      isActive: false,
      isVisible: true,
      isNullable: f.isNullable ?? true,
      // סכימה מוצעת רק לשדה מספרי
      isSummable: this.isNumeric(dataType),
      isGroupable: false,
      isFilterable: false,
      filterInputType: null,
      valueSource: null,
      displayOrder: index + 1
    };
  }

  private defaultInputType(dataType: string): string {
    if (this.isNumeric(dataType)) {
      return 'NUMBER';
    }
    return DATE_TYPES.test((dataType ?? '').trim()) ? 'DATE' : 'TEXT';
  }

  private showValidation(messages: string[]): void {
    this.validationMessages.set(messages);
    this.validationOpen.set(true);
  }

  private readError(err: unknown): string {
    const body = (err as { error?: unknown })?.error;
    if (typeof body === 'string') {
      return body;
    }
    const detail = (body as { detail?: string })?.detail;
    return detail ?? 'שמירת מקור המידע נכשלה.';
  }
}
