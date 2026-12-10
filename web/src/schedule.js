export const localDay = (date=new Date()) => [
  date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0'),
].join('-');
export const localDate = day => new Date(`${day}T12:00:00`);
export const dateLabel = new Intl.DateTimeFormat('uk-UA',{dateStyle:'long'});
