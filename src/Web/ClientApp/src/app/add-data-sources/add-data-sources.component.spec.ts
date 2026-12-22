import { ComponentFixture, TestBed } from '@angular/core/testing';

import { AddDataSourcesComponent } from './add-data-sources.component';

describe('AddDataSourcesComponent', () => {
  let component: AddDataSourcesComponent;
  let fixture: ComponentFixture<AddDataSourcesComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AddDataSourcesComponent]
    })
    .compileComponents();

    fixture = TestBed.createComponent(AddDataSourcesComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
