type Props = {
  typeId: string;
  name?: string;
  size?: number;
};

export default function VillageEquipmentIcon({ typeId, name, size = 14 }: Props) {
  const common = {
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  };

  if (typeId === 'ac') {
    return (
      <svg {...common}>
        <rect x="3.5" y="5" width="17" height="10.5" rx="2" />
        <path d="M6.5 9h11M6.5 12h11" />
        <path d="M8 18.5c.6.7 1.4.7 2 0s1.4-.7 2 0 1.4.7 2 0 1.4-.7 2 0" />
      </svg>
    );
  }

  if (typeId === 'rechaud') {
    return (
      <svg {...common}>
        <circle cx="12" cy="13.5" r="5.2" />
        <circle cx="12" cy="13.5" r="2.1" />
        <path d="M12 4.2c.8 1.4.4 2.4-.4 3.1" />
        <path d="M9.2 5.4c.5 1 .2 1.8-.4 2.3" />
        <path d="M14.8 5.4c.5 1 .2 1.8-.4 2.3" />
      </svg>
    );
  }

  if (typeId === 'chauffe-eau') {
    return (
      <svg {...common}>
        <rect x="7" y="3.5" width="10" height="17" rx="3.2" />
        <path d="M10 8.2h4M10 11.4h4" />
        <path d="M12 16.2c.9 1.1.9 2.2 0 3.1-.9-.9-.9-2 0-3.1Z" />
      </svg>
    );
  }

  return (
    <svg {...common} aria-label={name}>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M8 12h8" />
    </svg>
  );
}
