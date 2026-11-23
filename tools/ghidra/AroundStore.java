// Headless Ghidra script: disassemble around an instruction whose END is known (RIP after a hardware write watchpoint).
// Args: <rva-after-write hex> [window bytes before, default 0x180] [instructions after, default 60]
import ghidra.app.script.GhidraScript;
import ghidra.app.cmd.disassemble.DisassembleCommand;
import ghidra.program.model.address.*;
import ghidra.program.model.listing.*;

public class AroundStore extends GhidraScript {
    @Override
    public void run() throws Exception {
        String[] a = getScriptArgs();
        long rvaAfter = Long.decode(a[0]);
        long before = a.length > 1 ? Long.decode(a[1]) : 0x180;
        int after = a.length > 2 ? Integer.decode(a[2]) : 60;
        Address base = currentProgram.getImageBase();
        Address end = base.add(rvaAfter);
        Listing listing = currentProgram.getListing();

        // 1) which start address decodes to an instruction ending exactly at `end`?
        println("=== candidates for the store instruction ending at " + end + " (RVA 0x" + Long.toHexString(rvaAfter) + ")");
        Address store = null;
        for (int len = 15; len >= 2; len--) {
            Address s = end.subtract(len);
            clearListing(s, end.subtract(1));
            DisassembleCommand cmd = new DisassembleCommand(new AddressSet(s, s), null, false);
            cmd.applyTo(currentProgram, monitor);
            Instruction ins = listing.getInstructionAt(s);
            if (ins != null && ins.getMaxAddress().add(1).equals(end)) {
                println(String.format("  %s  len %d  %s", s, ins.getLength(), ins));
                if (store == null && ins.toString().toUpperCase().contains("MOV")) store = s;
            }
            clearListing(s, end.subtract(1));
        }
        if (store == null) { println("no MOV candidate found"); return; }

        // 2) flow-disassemble from a few bytes back so we get a coherent listing, then print the window
        Address winStart = store.subtract(before);
        for (Address p = winStart; p.compareTo(store) < 0; p = p.add(1)) {
            // try starts until one flows into the store instruction
            clearListing(winStart, store.add(0x400));
            new DisassembleCommand(p, null, true).applyTo(currentProgram, monitor);
            if (listing.getInstructionAt(store) != null) { winStart = p; break; }
        }
        clearListing(winStart, store.add(0x400));
        new DisassembleCommand(winStart, null, true).applyTo(currentProgram, monitor);
        new DisassembleCommand(store, null, true).applyTo(currentProgram, monitor);
        println("=== listing from " + winStart + " (store marked >>)");
        Instruction ins = listing.getInstructionAt(winStart);
        int shownAfter = 0;
        while (ins != null && shownAfter < after) {
            long rva = ins.getAddress().subtract(base);
            String mark = ins.getAddress().equals(store) ? ">>" : "  ";
            println(String.format("%s +0x%06X  %-10s %s", mark, rva, bytesHex(ins), ins));
            if (ins.getAddress().compareTo(store) > 0) shownAfter++;
            ins = ins.getNext();
        }
    }

    private String bytesHex(Instruction ins) throws Exception {
        StringBuilder sb = new StringBuilder();
        for (byte b : ins.getBytes()) sb.append(String.format("%02x", b));
        return sb.length() > 20 ? sb.substring(0, 20) : sb.toString();
    }
}
