import btools.expressions.BExpressionContextWay;
import btools.expressions.BExpressionMetaData;
import java.io.File;

// java -cp server.jar routing/test/Access.java lookups.dat routing/profiles/ride.brf
class Access {
    static void check(BExpressionContextWay way, boolean reverse, String tags, int expected) {
        int[] data = way.createNewLookupData();
        data[0] = reverse ? 2 : 0;
        for (String tag : ("highway=residential " + tags).split(" ")) {
            String[] pair = tag.split("=");
            way.addLookupValue(pair[0], pair[1], data);
        }
        way.evaluate(data);
        float cost = way.getVariableValue("costfactor", -1);
        int actual = cost >= 10000 ? 2 : cost >= 5 ? 1 : 0;
        if (actual != expected) throw new AssertionError(tags + " reverse=" + reverse + " cost=" + cost);
    }

    public static void main(String[] args) {
        var meta = new BExpressionMetaData();
        var way = new BExpressionContextWay(meta);
        meta.readMetaData(new File(args[0]));
        way.parseFile(new File(args[1]), "global");
        // 0 cycle, 1 push, 2 excluded
        check(way, true, "oneway=yes foot=yes", 1);
        check(way, true, "oneway=yes access=military", 2);
        check(way, false, "bicycle=dismount access=permit", 2);
        check(way, true, "oneway:bicycle=yes foot=no", 2);
        check(way, true, "oneway:bicycle=yes foot=yes", 1);
        check(way, true, "oneway=yes foot=no cycleway:left=opposite_lane", 0);
        check(way, true, "oneway=yes foot=no bicycle:backward=yes", 0);
        check(way, false, "bicycle:forward=no foot=no", 2);
        check(way, true, "oneway=yes foot=no", 2);
        check(way, true, "oneway=yes foot=no oneway:bicycle=no", 0);
        check(way, true, "oneway=yes foot=no cycleway=opposite_lane", 0);
        check(way, false, "oneway=-1 foot=no", 2);
        check(way, false, "oneway=-1 foot=no oneway:bicycle=no", 0);
        check(way, false, "bicycle=dismount foot=no", 2);
        check(way, false, "bicycle=dismount access=private", 2);
        check(way, true, "oneway=yes foot=private", 2);
        check(way, true, "oneway=yes foot=permit", 2);
        check(way, false, "bicycle=dismount foot=yes", 1);
    }
}
