import { harnessColour, harnessName } from '../harness'

export const HarnessDot = ({ id }: { id: string }) => <i className="hdot" style={{ background: harnessColour(id) }} aria-hidden="true" />
export const HarnessTag = ({ id }: { id: string }) => <span className="htag"><HarnessDot id={id} />{harnessName(id)}</span>
