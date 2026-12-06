// Subscription plans. `null` means unlimited.
export const PLANS = {
  free: {
    id: 'free',
    name: 'Free',
    price: 0,
    agents: 2,
    ticketsPerMonth: 100,
    api: false,
    features: ['2 agents', '100 tickets / month', 'Branded customer portal', 'Email notifications'],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    price: 29,
    agents: 10,
    ticketsPerMonth: null,
    api: true,
    features: ['10 agents', 'Unlimited tickets', 'REST API & API keys', 'Internal notes & CSAT ratings'],
  },
  business: {
    id: 'business',
    name: 'Business',
    price: 99,
    agents: null,
    ticketsPerMonth: null,
    api: true,
    features: ['Unlimited agents', 'Unlimited tickets', 'REST API & API keys', 'Priority support'],
  },
};

export function getPlan(id) {
  return PLANS[id] || PLANS.free;
}
