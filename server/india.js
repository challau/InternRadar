import { readFileSync } from 'node:fs';

const regions = JSON.parse(readFileSync(new URL('../data/india-locations.json', import.meta.url), 'utf8'));
const normalize = text => String(text || '').normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const aliases = [
  'Bengaluru', 'Bangalore', 'Delhi NCR', 'New Delhi', 'NCR Delhi', 'Greater Noida', 'Noida',
  'Gurgaon', 'Gurugram', 'Bombay', 'Calcutta', 'Kolkata', 'Madras', 'Chennai',
  'Bhubaneswar', 'Vizag', 'Trivandrum', 'Thiruvananthapuram', 'Kochi', 'Cochin',
  'Mysore', 'Mysuru', 'Mangalore', 'Mangaluru', 'Baroda', 'Pondicherry', 'Mohali',
  'Allahabad', 'Prayagraj', 'Orissa', 'Dadra and Nagar Haveli and Daman and Diu',
  'Daman', 'Diu', 'Dadra and Nagar Haveli', 'Port Blair', 'Sri Vijaya Puram',
  'Amaravati', 'Agartala', 'Panaji', 'Panjim', 'Naya Raipur', 'Nava Raipur',
  'Bhubaneshwar', 'Trichy', 'Trichur', 'Pimpri Chinchwad', 'Bangalore Urban',
  'GIFT City', 'Cyberabad', 'Secunderabad', 'Navi Mumbai', 'Thane', 'भारत', 'Bharat',
];
const places = new Set([...Object.keys(regions), ...Object.values(regions).flat(), ...aliases].map(normalize));
// Do not treat generic words or homonyms as location evidence on their own.
for (const place of ['north','south','east','west','central','island','international','bali','bari','washington','georgia','victoria','orange','toronto','london','remote','hybrid','sydney','mon','ntr','none','other','usa','united states','canada','home','multiple','global','asia','worldwide','']) places.delete(place);

const indiaCode = /^(?:india|in|ind|bharat|भारत)$/i;
const outside = /\b(?:korea|japan|china|bali|italy|spain|switzerland|thailand|pakistan|pk|pak|sindh|bangladesh|sri lanka|nepal|indonesia|united states|united kingdom|uae|united arab emirates|canada|australia|usa|us|uk|singapore|germany|philippines|indiana|california|texas|ohio|new york|ontario|maryland|louisiana|ca|ny|tx|oh|nj|la|md|il|pa|mi|or|wa)\b/i;
const excluded = /\b(?:except(?: for)?|excluding|outside(?: of)?|not in|not available in|non) (?:(?:candidates|applicants|residents) (?:from|in|of) )?(?:india|ind)\b|\b(?:india|ind) (?:is )?(?:excluded|not (?:eligible|supported|allowed|available|included))\b/i;
const cities = /\b(?:mumbai|pune|bengaluru|bangalore|chennai|gurugram|gurgaon|hyderabad|kolkata|noida|delhi|ahmedabad|coimbatore|kochi)\b/i;

function matchesPart(part) {
  if (/\bindia\b/i.test(part)) return true;
  if (outside.test(part) || /,\s*ON\b/.test(part)) return false;
  if (cities.test(part)) return true;
  return part.split(/[,():]|\s+-\s+/).some(piece => {
    const name = normalize(piece).replace(/\b(?:remote|onsite|hybrid|on site|office|district|location|work from home)\b/g, ' ').replace(/\s+/g, ' ').trim();
    return places.has(name) && (name.length >= 4 || /^(goa|diu|leh|mau|una)$/.test(name));
  });
}

// Scope comes from the vacancy, never from the employer's headquarters.
// Keep only Indian locations on a posting advertised in multiple countries.
export function indiaLocation(record) {
  const country = String(record.country || '').trim();
  const hasCode = indiaCode.test(country) || (Array.isArray(record.countries) && record.countries.some(c => indiaCode.test(c)));
  const text = String(record.location_text || record.location || record.text ||
    [record.city, record.state].filter(Boolean).join(', ')).trim();
  if (country && !hasCode && !/^(?:unknown|not specified|multiple countries)$/i.test(country)) return null;
  if (excluded.test(text.replace(/[\s,:;().–—-]+/g, ' '))) return null;
  // A free-text IN may refer to Indiana. Only expand the unambiguous alpha-3
  // code in standalone or remote labels. Structured country codes are handled above.
  const parts = text.split(/\s*(?:[·;|]|(?<!\d)\/|\s+(?:\+|or)\s+)\s*/i).filter(Boolean)
    .map(part => part.replace(/^((?:(?:remote|hybrid|work from home)[\s,:()–—-]+)?)IND(\)?)$/i, '$1India$2'));
  const indian = parts.filter(matchesPart);
  if (indian.length) {
    return [...new Set(indian)].join(' · ');
  }
  if (!hasCode || (parts.length === 1 && (outside.test(text) || /,\s*ON\b/.test(text)))) return null;
  if (parts.length === 1 && /^(?:remote|hybrid|work from home)$/i.test(text)) return text + ' · India';
  if (parts.length === 1 && !/^(?:unknown|not specified|IN|IND|multiple locations)$/i.test(text)) return text + ', India';
  return 'India';
}
