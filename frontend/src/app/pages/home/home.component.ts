import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HeroSectionComponent } from '../../components/hero-section/hero-section.component';
import { CollectionsSectionComponent } from '../../components/collections-section/collections-section.component';
import { FeaturedProductsComponent } from '../../components/featured-products/featured-products.component';
import { BrandStoryComponent } from '../../components/brand-story/brand-story.component';
import { EditorialCampaignComponent } from '../../components/editorial-campaign/editorial-campaign.component';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [
    CommonModule,
    HeroSectionComponent,
    CollectionsSectionComponent,
    FeaturedProductsComponent,
    BrandStoryComponent,
    EditorialCampaignComponent
  ],
  template: `
    <app-hero-section></app-hero-section>
    <app-collections-section></app-collections-section>
    <app-featured-products></app-featured-products>
    <app-brand-story></app-brand-story>
    <app-editorial-campaign></app-editorial-campaign>
  `
})
export class HomeComponent {}
