import { Component, signal } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';

@Component({
  selector: 'app-management-data-sources',
  standalone: true,
  imports: [ButtonModule, DialogModule],
  templateUrl: './management-data-sources.component.html',
  styleUrl: './management-data-sources.component.scss'
})
export class ManagementDataSourcesComponent {
  /** האם דיאלוג "הוספת מקור מידע" פתוח */
  readonly addDialogVisible = signal(false);

  openAddDialog(): void {
    this.addDialogVisible.set(true);
  }

  closeAddDialog(): void {
    this.addDialogVisible.set(false);
  }
}
