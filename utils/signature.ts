import type { SalesPerson, User } from '../types';

export interface SignerDetails {
  name: string;
  title: string;
  phone: string;
  email: string;
  firstName: string;
}

const KNOWN_SIGNERS: Record<string, { name: string; title: string; phone: string; email: string }> = {
  kumar: {
    name: 'Kumar N',
    title: 'Senior officer Internal Sales',
    phone: '9620000947 / 9886058511',
    email: 'sales@siddhikabel.com',
  },
  vandita: {
    name: 'Vandita',
    title: 'Sales Co-Ordinator',
    phone: '7829111594',
    email: 'sales@siddhikabel.com',
  },
  ranjan: {
    name: 'Ranjan',
    title: 'Sales Co-Ordinator',
    phone: '9620000947 / 9886058511',
    email: 'sales@siddhikabel.com',
  },
  'ganavi n u': {
    name: 'Ganavi N U',
    title: 'Sales Co-Ordinator',
    phone: '9620000947 / 9886058511',
    email: 'ganavinu@siddhikabel.com',
  },
};

export function resolveSignerDetails(
  signerName?: string | null,
  salesPerson?: SalesPerson | null,
  salesPersons?: SalesPerson[] | null,
  fallbackUser?: User | null
): SignerDetails {
  const cleanName = (signerName || '').trim();
  const known = KNOWN_SIGNERS[cleanName.toLowerCase()];
  if (known) {
    return {
      ...known,
      firstName: known.name.split(' ')[0],
    };
  }

  const matchedSp =
    salesPerson ||
    (cleanName && salesPersons
      ? salesPersons.find(sp => sp.name.trim().toLowerCase() === cleanName.toLowerCase()) || null
      : null);

  if (matchedSp) {
    const name = matchedSp.name || cleanName || 'Sales Co-Ordinator';
    return {
      name,
      title: fallbackUser?.role === 'Management' ? 'Management' : 'Sales Co-Ordinator',
      phone: matchedSp.mobile || '9620000947 / 9886058511',
      email: matchedSp.email || fallbackUser?.email || 'sales@siddhikabel.com',
      firstName: name.split(' ')[0],
    };
  }

  const name = cleanName || fallbackUser?.name || 'Sales Co-Ordinator';
  return {
    name,
    title: fallbackUser?.role && fallbackUser.role !== 'Admin' ? fallbackUser.role : 'Sales Co-Ordinator',
    phone: '9620000947 / 9886058511',
    email: fallbackUser?.email || 'sales@siddhikabel.com',
    firstName: name.split(' ')[0],
  };
}
