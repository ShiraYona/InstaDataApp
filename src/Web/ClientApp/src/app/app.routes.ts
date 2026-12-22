import { Routes } from '@angular/router';
import { DataManagementScreen } from './DataManagementScreen/DataManagementScreen';
export const routes: Routes = [
  {
    path: 'control-panel',
    loadComponent: () => import('./control-panel/control-panel.component').then(m => m.ControlPanelComponent),
    data: { crumb: 'מערכת ניהול ובקרה', title: 'סקירה תפעולית' }
  },
  {
    path: 'detailed-dialogue/:key',
    loadComponent: () => import('./detailed-dialogue/detailed-dialogue.component').then(m => m.DetailedDialogueComponent),
    data: { crumb: 'פירוט נתון', title: 'פירוט נתון' }
  },
  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'control-panel'
  },
  {
    path: 'new-data-entry',
    loadComponent: () =>
      import('./adding-new-data-entry/adding-new-data-entry.component').then(
        m => m.AddingNewDataEntryComponent
      )
  },
  {
    path: 'data-management',
    loadComponent: () => import('./DataManagementScreen/DataManagementScreen').then(m => m.DataManagementScreen),
    data: { crumb: 'ניהול נתונים', title: 'קטלוג נתונים דינמי' }
  },
  {
    path: 'catalog-of-sources',
    loadComponent: () =>
      import('./catalog-of-sources/catalog-of-sources.component').then(
        m => m.CatalogOfSourcesComponent
      ),
    data: { crumb: 'קטלוג מקורות', title: 'אישור מקורות נתונים' }
  },
  {
    path: 'management-data-sources',
    loadComponent: () =>
      import('./management-data-sources/management-data-sources.component').then(
        m => m.ManagementDataSourcesComponent
      ),
    data: { crumb: 'ניהול מקורות נתונים', title: 'ניהול מקורות נתונים' }
  },
  {
    path: 'display-management',
    loadComponent: () =>
      import('./display-management/display-management.component').then(
        m => m.DisplayManagementComponent
      ),
    data: { crumb: 'ניהול תצוגה', title: 'פריסת כרטיסים' }
  },
  {
    path: 'tasks/:id',
    loadComponent: () => import('./tasks-control/tasks-control.component').then(m => m.TasksControlComponent),
    data: { crumb: 'משימות ובקרה', title: 'ניהול טיפול' }
  },
  {
    path: 'tasks',
    loadComponent: () => import('./tasks-control/tasks-control.component').then(m => m.TasksControlComponent),
    data: { crumb: 'משימות ובקרה', title: 'ניהול טיפול' }
  },
  { path: '**', redirectTo: '' } 
];
