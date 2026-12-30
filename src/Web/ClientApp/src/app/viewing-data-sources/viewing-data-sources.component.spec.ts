import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ViewingDataSourcesComponent } from './viewing-data-sources.component';

describe('ViewingDataSourcesComponent', () => {
  let component: ViewingDataSourcesComponent;
  let fixture: ComponentFixture<ViewingDataSourcesComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ViewingDataSourcesComponent]
    })
    .compileComponents();

    fixture = TestBed.createComponent(ViewingDataSourcesComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
