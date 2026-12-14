// Coordinate facts and provenance in docs/GIS_BASEMAP.md. No asset or private POI data.
const places: [string, string, number, number, number, string?][] = [
  ['Blida', 'البليدة', 2.83194, 36.46861, 5],
  ['Bouïra', 'البويرة', 3.90139, 36.38, 6],
  ['Béjaïa', 'بجاية', 5.06417, 36.75111, 5],
  ['Sétif', 'سطيف', 5.41, 36.19, 4],
  ['Skikda', 'سكيكدة', 6.9, 36.867, 5],
  ['Batna', 'باتنة', 6.167, 35.55, 4],
  ['Tizi Ouzou', 'تيزي وزو', 4.05, 36.717, 5],
  ['Jijel', 'جيجل', 5.75, 36.817, 6],
  ['Biskra', 'بسكرة', 5.733, 34.85, 4],
  ['Ouargla', 'ورقلة', 5.317, 31.95, 4],
  ['Laghouat', 'الأغواط', 2.875, 33.80278, 5],
  ['Hassi Messaoud', 'حاسي مسعود', 6.067, 31.7, 5],
  ["Hassi R'Mel", 'حاسي الرمل', 3.271, 32.928, 5],
  ['Tiaret', 'تيارت', 1.317, 35.367, 5],
  ["M’Sila", 'المسيلة', 4.54722, 35.70194, 5],
  ['El Oued', 'الوادي', 6.86056, 33.36111, 5],
  ['Tébessa', 'تبسة', 8.117, 35.4, 5],
  ['Chlef', 'الشلف', 1.33167, 36.16472, 5],
  ['Tlemcen', 'تلمسان', -1.31667, 34.88278, 5],
  ['Arzew', 'أرزيو', -.317, 35.85, 6],
  ['Béni Saf', 'بني صاف', -1.383, 35.3, 6],
  ['Timgad', 'تيمقاد', 6.46861, 35.48417, 5, 'Timgad'],
  ['Djémila', 'جميلة', 5.733, 36.317, 5, 'Djémila'],
  ['Chréa National Park', 'الحظيرة الوطنية للشريعة', 2.87, 36.4, 6, 'Parc national de Chréa'],
];

export function algeriaMapPlaces(language: string) {
  return places.map(([name, arabic, lon, lat, rank, french]) => ({
    label: language === 'ar' ? arabic : language === 'fr' && french ? french : name,
    at: [lon, lat] as [number, number], rank, capital: false, landmark: !!french, supplement: true,
    aliases: [name, arabic, french ?? name],
  }));
}
