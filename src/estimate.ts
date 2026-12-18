const moneyPattern = /^(?:\d{1,6}|\d{1,3},\d{3})(?:\.\d{1,2})?$/;
const countPattern = /^\d{1,4}$/;

export const directCosts = ['venue_cost', 'transport_1_amount', 'transport_2_amount', 'other_1_amount', 'other_2_amount'];

function satang(value:string):bigint | null {
  if (!moneyPattern.test(value)) return null;
  const [baht, fraction = ''] = value.replace(/,/g,'').split('.');
  return BigInt(baht)*100n + BigInt(fraction.padEnd(2,'0'));
}

function amount(value:bigint) {
  const whole = new Intl.NumberFormat('en-US').format(value/100n);
  return value%100n === 0n ? whole : whole+'.'+String(value%100n).padStart(2,'0');
}

function thaiInteger(value:bigint, hasPrefix=false):string {
  if (value >= 1000000n) {
    const remainder = value%1000000n;
    return thaiInteger(value/1000000n)+'ล้าน'+(remainder ? thaiInteger(remainder,true) : '');
  }
  const digits = ['ศูนย์','หนึ่ง','สอง','สาม','สี่','ห้า','หก','เจ็ด','แปด','เก้า'];
  const place = ['','สิบ','ร้อย','พัน','หมื่น','แสน'];
  const text = String(value);
  return Array.from(text,(character,index) => {
    const digit = Number(character);
    const unit = text.length-index-1;
    if (!digit) return '';
    if (unit === 0 && digit === 1 && (text.length > 1 || hasPrefix)) return 'เอ็ด';
    if (unit === 1 && digit === 1) return 'สิบ';
    if (unit === 1 && digit === 2) return 'ยี่สิบ';
    return digits[digit]+place[unit];
  }).join('');
}

function thaiMoney(baht:bigint, fraction:bigint) {
  return (baht ? thaiInteger(baht)+'บาท' : fraction ? '' : 'ศูนย์บาท') +
    (fraction ? thaiInteger(fraction)+'สตางค์' : 'ถ้วน');
}

export function loanAmountWords(input:string) {
  const value = input.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value)) return '';
  const [whole, part=''] = value.replace(/,/g,'').split('.');
  return thaiMoney(BigInt(whole),BigInt(part.padEnd(2,'0')));
}

export function estimateFields(values:Record<string,string>, rows:string[]) {
  const computed:Record<string,string> = {};
  let total = 0n;
  let any = false;
  const invalidFields:string[] = [];
  for (const row of rows) {
    const [people,rate,days] = ['people','rate','days'].map(key => (values[row+'_'+key] || '').trim());
    computed[row+'_total'] = '';
    if (!people && !rate && !days) continue;
    const cost = satang(rate);
    if (!countPattern.test(people) || !countPattern.test(days) || cost === null) {
      if (!countPattern.test(people)) invalidFields.push(row+'_people');
      if (cost === null) invalidFields.push(row+'_rate');
      if (!countPattern.test(days)) invalidFields.push(row+'_days');
      continue;
    }
    const subtotal = BigInt(people)*cost*BigInt(days);
    total += subtotal;
    any = true;
    computed[row+'_total'] = amount(subtotal);
  }
  for (const key of directCosts) {
    const raw = (values[key] || '').trim();
    if (!raw) continue;
    const cost = satang(raw);
    if (cost === null) { invalidFields.push(key); continue; }
    total += cost;
    any = true;
  }
  computed['estimate_grand_total'] = any ? amount(total) : '';
  computed['estimate_total_words'] = any ? thaiMoney(total/100n,total%100n) : '';
  return {computed,invalidFields};
}
