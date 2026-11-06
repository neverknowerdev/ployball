import countryList from '@/public/countryList.json';

// Best guess of the player's country without asking for any permission: the
// region of the browser's languages (pt-BR -> BR), else the time zone.

const TZ_COUNTRY: Record<string, string> = {
    'Europe/London': 'GB', 'Europe/Dublin': 'IE', 'Europe/Lisbon': 'PT', 'Atlantic/Madeira': 'PT', 'Atlantic/Azores': 'PT',
    'Europe/Madrid': 'ES', 'Atlantic/Canary': 'ES', 'Europe/Paris': 'FR', 'Europe/Berlin': 'DE', 'Europe/Rome': 'IT',
    'Europe/Amsterdam': 'NL', 'Europe/Brussels': 'BE', 'Europe/Luxembourg': 'LU', 'Europe/Zurich': 'CH', 'Europe/Vienna': 'AT',
    'Europe/Prague': 'CZ', 'Europe/Bratislava': 'SK', 'Europe/Warsaw': 'PL', 'Europe/Budapest': 'HU', 'Europe/Bucharest': 'RO',
    'Europe/Sofia': 'BG', 'Europe/Athens': 'GR', 'Europe/Belgrade': 'RS', 'Europe/Zagreb': 'HR', 'Europe/Ljubljana': 'SI',
    'Europe/Copenhagen': 'DK', 'Europe/Stockholm': 'SE', 'Europe/Oslo': 'NO', 'Europe/Helsinki': 'FI', 'Atlantic/Reykjavik': 'IS',
    'Europe/Tallinn': 'EE', 'Europe/Riga': 'LV', 'Europe/Vilnius': 'LT', 'Europe/Kyiv': 'UA', 'Europe/Kiev': 'UA',
    'Europe/Minsk': 'BY', 'Europe/Moscow': 'RU', 'Europe/Istanbul': 'TR', 'Europe/Chisinau': 'MD', 'Asia/Tbilisi': 'GE', 'Asia/Yerevan': 'AM',
    'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US', 'America/Los_Angeles': 'US', 'America/Phoenix': 'US',
    'America/Anchorage': 'US', 'Pacific/Honolulu': 'US', 'America/Toronto': 'CA', 'America/Vancouver': 'CA', 'America/Edmonton': 'CA',
    'America/Halifax': 'CA', 'America/Winnipeg': 'CA', 'America/Mexico_City': 'MX', 'America/Monterrey': 'MX', 'America/Bogota': 'CO',
    'America/Lima': 'PE', 'America/Santiago': 'CL', 'America/Argentina/Buenos_Aires': 'AR', 'America/Buenos_Aires': 'AR',
    'America/Sao_Paulo': 'BR', 'America/Fortaleza': 'BR', 'America/Manaus': 'BR', 'America/Bahia': 'BR', 'America/Recife': 'BR',
    'America/Montevideo': 'UY', 'America/Asuncion': 'PY', 'America/La_Paz': 'BO', 'America/Caracas': 'VE', 'America/Guayaquil': 'EC',
    'America/Panama': 'PA', 'America/Costa_Rica': 'CR', 'America/Guatemala': 'GT', 'America/Havana': 'CU', 'America/Jamaica': 'JM',
    'Africa/Cairo': 'EG', 'Africa/Lagos': 'NG', 'Africa/Accra': 'GH', 'Africa/Nairobi': 'KE', 'Africa/Johannesburg': 'ZA',
    'Africa/Casablanca': 'MA', 'Africa/Algiers': 'DZ', 'Africa/Tunis': 'TN', 'Africa/Addis_Ababa': 'ET', 'Africa/Dakar': 'SN',
    'Africa/Kampala': 'UG', 'Africa/Dar_es_Salaam': 'TZ',
    'Asia/Dubai': 'AE', 'Asia/Riyadh': 'SA', 'Asia/Qatar': 'QA', 'Asia/Tehran': 'IR', 'Asia/Baghdad': 'IQ', 'Asia/Jerusalem': 'IL',
    'Asia/Karachi': 'PK', 'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN', 'Asia/Dhaka': 'BD', 'Asia/Colombo': 'LK', 'Asia/Kathmandu': 'NP',
    'Asia/Bangkok': 'TH', 'Asia/Ho_Chi_Minh': 'VN', 'Asia/Jakarta': 'ID', 'Asia/Kuala_Lumpur': 'MY', 'Asia/Singapore': 'SG',
    'Asia/Manila': 'PH', 'Asia/Shanghai': 'CN', 'Asia/Hong_Kong': 'CN', 'Asia/Taipei': 'TW', 'Asia/Seoul': 'KR', 'Asia/Tokyo': 'JP',
    'Asia/Almaty': 'KZ', 'Asia/Tashkent': 'UZ', 'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Australia/Brisbane': 'AU',
    'Australia/Perth': 'AU', 'Australia/Adelaide': 'AU', 'Pacific/Auckland': 'NZ',
};

/** The `countryList.json` index (as a string, like the dropdown values) of the player's likely country. */
export function detectCountryIndex(): string | null {
    try {
        const byCode = (code: string | undefined) => {
            if (!code) return null;
            const c = countryList.find((x) => x.code === code.toUpperCase());
            return c ? String(c.index) : null;
        };
        const langs = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : [];
        for (const l of langs) {
            const region = (l || '').split('-').slice(1).find((p) => /^[A-Za-z]{2}$/.test(p));
            const hit = byCode(region);
            if (hit) return hit;
        }
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        return byCode(TZ_COUNTRY[tz]);
    } catch {
        return null;
    }
}
