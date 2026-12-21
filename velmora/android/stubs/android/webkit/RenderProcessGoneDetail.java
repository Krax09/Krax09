package android.webkit;

/**
 * Заглушка класса API 26 только для компиляции против android-23.jar.
 * В APK не попадает: на устройстве используется настоящий класс из системы.
 */
public abstract class RenderProcessGoneDetail {
    public abstract boolean didCrash();

    public abstract int rendererPriorityAtExit();
}
