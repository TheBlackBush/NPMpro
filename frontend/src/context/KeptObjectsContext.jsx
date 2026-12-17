import { createContext, use } from "react";
import { keptObjects } from "src/modules/KeptObjects";

const KeptObjectsContext = createContext(keptObjects(undefined));

/** The certificates and access lists of another owner the host of this window uses: { certificates, accessLists } */
export const useKeptObjects = () => use(KeptObjectsContext);

export const KeptObjectsProvider = KeptObjectsContext.Provider;
