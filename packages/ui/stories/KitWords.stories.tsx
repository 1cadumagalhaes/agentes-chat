import type { Meta, StoryObj } from "@storybook/react-vite";
import { CloseButton } from "../src/components/CloseButton";
import { KitWords, type KitWordsValue } from "../src/components/KitWords";
import { MenuItem, MoreMenu } from "../src/components/Menu";
import { SettingRow } from "../src/components/Settings";

const portuguese: KitWordsValue = {
  close: "Fechar",
  more: "Mais opções",
  discardChanges: "Descartar alterações?",
  discard: "Descartar",
  keepEditing: "Continuar editando",
  about: (label) => `Sobre ${label}`,
};

const meta = {
  title: "Kit/Foundations/KitWords",
  component: KitWords,
  parameters: { layout: "centered" },
  args: { value: portuguese, children: null },
} satisfies Meta<typeof KitWords>;

export default meta;
type Story = StoryObj<typeof meta>;

const frames = (
  <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
    <CloseButton onClick={() => {}} />
    <MoreMenu>
      <MenuItem>Rename</MenuItem>
    </MoreMenu>
    <div style={{ width: 280 }}>
      <SettingRow title="Time zone" hint="Used for routines and reminders." />
    </div>
  </div>
);

export const English: Story = {
  name: "No provider (English)",
  render: () => frames,
};
export const Portuguese: Story = {
  render: (args) => <KitWords value={args.value}>{frames}</KitWords>,
};
export const LongWords: Story = {
  name: "Long words",
  args: {
    value: {
      ...portuguese,
      close: "Fechar esta janela e voltar para a lista de agentes do workspace Acme",
      about: (label) => `Saiba mais sobre a configuração de ${label} neste workspace`,
    },
  },
  render: (args) => <KitWords value={args.value}>{frames}</KitWords>,
};
