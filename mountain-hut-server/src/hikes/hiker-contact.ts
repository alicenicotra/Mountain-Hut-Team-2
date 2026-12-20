import { usersTable } from "#src/db/schema";

export const hikerContactProjection = {
  hikerName: usersTable.name,
  hikerSurname: usersTable.surname,
  hikerPhoneNumber: usersTable.phoneNumber,
};

export function hikerContact(row: {
  hikerName: string; hikerSurname: string | null; hikerPhoneNumber: string | null;
}) {
  return { name: row.hikerName, surname: row.hikerSurname, phoneNumber: row.hikerPhoneNumber };
}
