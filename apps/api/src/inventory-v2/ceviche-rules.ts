export interface ProteinRule {
    std: number;
    premium: number;
}

export interface SizeRule {
    totalWeight: number;
    proteinTotal: number;
    baseWeight: number;
    distribution: {
        1: number;
        2: {
            equal: number;
            withPremium: ProteinRule;
        };
        3: {
            equal: number;
            withPremium: ProteinRule;
        };
    };
}

export const CEVICHE_RULES: Record<string, SizeRule> = {
    '1000': {
        totalWeight: 1000,
        proteinTotal: 360,
        baseWeight: 640,
        distribution: {
            1: 360,
            2: { equal: 180, withPremium: { std: 240, premium: 120 } },
            3: { equal: 120, withPremium: { std: 140, premium: 80 } },
        },
    },
    '750': {
        totalWeight: 750,
        proteinTotal: 280,
        baseWeight: 470,
        distribution: {
            1: 280,
            2: { equal: 140, withPremium: { std: 200, premium: 80 } },
            3: { equal: 94, withPremium: { std: 110, premium: 60 } },
        },
    },
    '500': {
        totalWeight: 500,
        proteinTotal: 180,
        baseWeight: 320,
        distribution: {
            1: 180,
            2: { equal: 90, withPremium: { std: 120, premium: 60 } },
            3: { equal: 60, withPremium: { std: 70, premium: 40 } },
        },
    },
    '350': {
        totalWeight: 350,
        proteinTotal: 140,
        baseWeight: 210,
        distribution: {
            1: 140,
            2: { equal: 70, withPremium: { std: 100, premium: 40 } },
            3: { equal: 46, withPremium: { std: 56, premium: 30 } },
        },
    },
    '250': {
        totalWeight: 250,
        proteinTotal: 100,
        baseWeight: 150,
        distribution: {
            1: 100,
            2: { equal: 50, withPremium: { std: 70, premium: 30 } },
            3: { equal: 34, withPremium: { std: 40, premium: 20 } },
        },
    },
};
