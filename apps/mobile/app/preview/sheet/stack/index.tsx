import { PushedLargeTitle } from "@/features/shared/PushedLargeTitle";
import { goBack } from "@/features/shared/parts";
import { GroupedList, GroupedRow } from "@/ui";

/** Measuring builds only: the first screen of the stack inside the preview's sheet, with the bar's "+" and close. */
export default function PreviewSheetRoot() {
  return (
    <PushedLargeTitle
      title="Conectores"
      grouped
      actions={[
        { icon: "plus", sf: "plus", label: "Adicionar", onPress: () => {} },
        { icon: "x", sf: "xmark", label: "Fechar", onPress: () => goBack() },
      ]}
    >
      <GroupedList>
        {Array.from({ length: 14 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows that stand for a list, in order
          <GroupedRow key={i} icon="plug" label={`Serviço ${i + 1}`} chevron onPress={() => {}} />
        ))}
      </GroupedList>
    </PushedLargeTitle>
  );
}
