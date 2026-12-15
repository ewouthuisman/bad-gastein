import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WeatherCard } from '../../src/features/berg/WeatherCard';

const DAYS = 16;
const daily = () => {
  const time = Array.from({ length: DAYS }, (_, i) => `2027-03-${String(i + 1).padStart(2, '0')}`);
  const fill = (v: number) => time.map(() => v);
  return {
    daily: {
      time,
      temperature_2m_min: fill(-5),
      temperature_2m_max: fill(2),
      snowfall_sum: fill(1),
      wind_speed_10m_max: fill(20),
      cloud_cover_mean: fill(50),
      precipitation_sum: fill(1),
      sunshine_duration: fill(3600),
      weather_code: fill(3),
    },
  };
};

describe('WeatherCard', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('shows five days, all sixteen after "Laad meer", and five again after "Toon minder"', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify([daily(), daily()])));
    vi.stubGlobal('fetch', fetchMock);
    render(<WeatherCard />);
    const days = () => screen.getAllByRole('button', { name: /^Details / });
    expect(await screen.findAllByRole('button', { name: /^Details / })).toHaveLength(5);
    expect(String(fetchMock.mock.calls[0][0])).toContain('forecast_days=16');
    expect(screen.queryByText(/Tik op een dag/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Laad meer' }));
    expect(days()).toHaveLength(DAYS);
    await userEvent.click(screen.getByRole('button', { name: 'Toon minder' }));
    expect(days()).toHaveLength(5);
  });
});
