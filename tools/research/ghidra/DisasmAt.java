// Headless Ghidra script: flow-disassemble N instructions starting at an RVA. Args: <rva hex> [count, default 60]
import ghidra.app.script.GhidraScript;
import ghidra.app.cmd.disassemble.DisassembleCommand;
import ghidra.program.model.address.*;
import ghidra.program.model.listing.*;

public class DisasmAt extends GhidraScript {
    @Override
    public void run() throws Exception {
        String[] a = getScriptArgs();
        Address base = currentProgram.getImageBase();
        Address start = base.add(Long.decode(a[0]));
        int count = a.length > 1 ? Integer.decode(a[1]) : 60;
        new DisassembleCommand(start, null, true).applyTo(currentProgram, monitor);
        Instruction ins = currentProgram.getListing().getInstructionAt(start);
        println("=== " + count + " instructions from RVA 0x" + Long.toHexString(start.subtract(base)));
        for (int i = 0; i < count && ins != null; i++) {
            println(String.format("  +0x%06X  %s", ins.getAddress().subtract(base), ins));
            ins = ins.getNext();
        }
    }
}
