import { Pipe, PipeTransform } from '@angular/core';
import { formatINR } from '../../models/order.model';

@Pipe({
  name: 'inrCurrency',
  standalone: true,
  pure: true
})
export class InrCurrencyPipe implements PipeTransform {
  transform(amount: number | null | undefined): string {
    return formatINR(Number(amount ?? 0));
  }
}
