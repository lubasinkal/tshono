// All dates and times in this app are UTC: the database session, the server and
// calendar dates (closing, available_from) alike. Never convert to a local zone.
export const CONTACT_EMAIL = 'tshono@mail.lubasiverse.com'

export const SECTORS = [
  'Finance', 'Education', 'Engineering', 'Mining', 'Security', 'Healthcare',
  'Technology', 'Marketing', 'Retail', 'Maintenance', 'Human Resources',
  'Construction', 'Administration', 'Science', 'Logistics', 'Hospitality',
  'Legal', 'Agriculture', 'Manufacturing', 'Government', 'NGO', 'General',
] as const

export const LOCATIONS = [
  'Gaborone', 'Francistown', 'Maun', 'Jwaneng', 'Letlhakane', 'Palapye',
  'Kasane', 'Serowe', 'Ramotswa', 'Ghanzi', 'Molepolole', 'Mogoditshane',
  'Tonota', 'Mochudi', 'Mahalapye', 'Remote', 'Botswana',
] as const
