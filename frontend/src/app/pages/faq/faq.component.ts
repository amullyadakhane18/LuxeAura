import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';

interface FaqItem {
  category: string;
  question: string;
  answer: string;
  isOpen?: boolean;
}

@Component({
  selector: 'app-faq',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './faq.component.html',
  styleUrl: './faq.component.css'
})
export class FaqComponent {
  readonly activeCategory = signal<string>('all');
  readonly openIndices = signal<Record<number, boolean>>({ 0: true });

  readonly faqs: FaqItem[] = [
    {
      category: 'hallmark',
      question: 'Are all LuxeAura gold jewels BIS 916 Hallmarked?',
      answer: 'Yes, without exception. Every single creation crafted in 22K or 18K gold carries the official Bureau of Indian Standards (BIS) hallmark and a unique 6-digit laser-etched HUID (Hallmark Unique Identification) code recognized and verifiable by the Government of India.'
    },
    {
      category: 'diamonds',
      question: 'How are LuxeAura diamonds graded and certified?',
      answer: 'All natural solitaire diamonds above 0.50 carats are accompanied by individual Gemological Institute of America (GIA) or International Gemological Institute (IGI) grading dossiers. Every stone is 100% natural, conflict-free, and adheres strictly to the Kimberley Process.'
    },
    {
      category: 'orders',
      question: 'How is high jewellery delivered safely across India?',
      answer: 'Deliveries are managed exclusively via Sequel Logistics or BVC Armored Transport. Orders are sealed within tamper-evident steel presentation chambers and are 100% transit-insured by the Maison until signature confirmation by the recipient at your doorstep.'
    },
    {
      category: 'orders',
      question: 'What is the LuxeAura return and exchange policy?',
      answer: 'We provide a 15-day complimentary return policy on non-custom creations in their original unworn condition with seals intact. Additionally, LuxeAura offers a Lifetime Buyback & Exchange policy on 22K gold and certified diamonds based on prevailing benchmark market rates.'
    },
    {
      category: 'bespoke',
      question: 'How do bespoke bridal commissions and trousseau suites work?',
      answer: 'Bespoke commissions begin with a private consultation with our Master Gemologist in Jaipur, Delhi, Mumbai, or via virtual session. We sketch custom Gouache archival plates and cast hand-carved wax models. Production timelines range from 4 to 12 weeks depending on complexity.'
    },
    {
      category: 'hallmark',
      question: 'What karat purities are used in LuxeAura jewellery?',
      answer: 'Our heritage temple and Polki designs are crafted in 22-karat (91.6% pure) solid gold with 24-karat pure gold foil Kundan settings. Modern diamond solitaires and gossamer tennis bracelets are set in 18-karat gold (yellow, white, rose) or Platinum 950. Sterling silver designs are 925 hallmarked.'
    },
    {
      category: 'bespoke',
      question: 'Can I visit a LuxeAura private salon without prior appointment?',
      answer: 'To preserve complete discretion and afford each patron uninterrupted gemological attention, private salon viewings in New Delhi (The Chanakya), Mumbai (Kala Ghoda), and Jaipur are conducted by prior appointment. Reservations can be made easily via our online concierge.'
    }
  ];

  toggleFaq(index: number): void {
    this.openIndices.update(state => ({
      ...state,
      [index]: !state[index]
    }));
  }

  isFaqOpen(index: number): boolean {
    return !!this.openIndices()[index];
  }

  setCategory(cat: string): void {
    this.activeCategory.set(cat);
  }

  get filteredFaqs(): { item: FaqItem; index: number }[] {
    const cat = this.activeCategory();
    return this.faqs
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => cat === 'all' || item.category === cat);
  }
}
