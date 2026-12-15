import { SoipenMeter } from '../features/soipen/SoipenMeter';
import { DrinkButtons } from '../features/soipen/DrinkButtons';
import { ChatPanel } from '../features/soipie/ChatPanel';
import { HouseInfoCard } from '../features/huis/HouseInfoCard';

export function AiTab() {
  return (
    <section className="page">
      <h1>Soipie</h1>
      <SoipenMeter />
      <ChatPanel />
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Drankje loggen</h2>
        <DrinkButtons />
      </div>
      <HouseInfoCard />
    </section>
  );
}
